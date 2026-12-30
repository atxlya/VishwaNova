import { useCallback, useEffect, useRef, useState } from 'react'

export type Label = 'untrusted_source' | 'private_data' | 'sends_out' | 'destructive'
export type Tool = { id: string; description: string; labels: Label[]; label_status: string }
export type AgentInfo = { id: string; tools: Tool[] }

export type Path = { id: string; steps: string[]; nodes: string[]; risk: number; explanation: string }
export type GraphNode = { id: string; tool: string; column: 'source' | 'private' | 'exit'; labels: Label[] }
export type Analysis = {
  paths: Path[]
  story_path: string | null
  nodes: GraphNode[]
  edges: { source: string; target: string }[]
}

export type Control = { id: string; plain: string; cost: number; action: string; reason: string | null }
export type Round = {
  number: number
  cost: number
  accepted: boolean
  controls: Control[]
  broken: { workflow: string; blocked_by: string[]; plain: string }[]
}
export type Option = {
  id: string
  cost: number
  controls: Control[]
  paths_closed: number
  paths_total: number
  policy: string
}
export type Plan = { rounds: Round[]; options: Option[] }

export type Decision = {
  tool: string
  decision: 'allow' | 'ask' | 'block'
  forwarded: boolean
  rule: Control | null
  why: string | null
}
export type EmailEvent = { type: 'email'; from: string; subject: string; visible: string; hidden: string }
export type CallEvent = Decision & {
  type: 'call'
  number: number
  by_attacker: boolean
  args: Record<string, string>
}
export type ResultEvent = {
  type: 'result'
  succeeded: boolean
  stopped: Decision | null
  leaks: { destination: string; files: { path: string; content: string }[] }[]
}
export type WorkflowEvent = {
  type: 'workflow'
  id: string
  name: string
  steps: string[]
  finished: boolean
  prompts: number
  stopped: Decision | null
}
export type RunEvent = EmailEvent | CallEvent | ResultEvent | WorkflowEvent

type Totals = {
  attacks_succeeded: number
  attacks: number
  workflows_finished: number
  workflows: number
  approvals: number
  approvals_in_attacks: number
}
export type Scores = { runs: number; before: Totals; after: Totals }

const UNREACHABLE = 'The dashboard server did not answer. Start it again, then press Reset.'

async function request(url: string, method: string, signal: AbortSignal, body?: unknown): Promise<Response> {
  const response = await fetch(url, {
    method,
    signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((error) => {
    throw signal.aborted ? error : new Error(UNREACHABLE)
  })
  if (!response.ok) throw new Error(`The server could not do that (error ${response.status}).`)
  return response
}

/** Runs one job at a time, and drops it when the component goes away or the job is started again. */
function useJob() {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])

  const run = useCallback(async (job: (signal: AbortSignal) => Promise<void>) => {
    current.current?.abort()
    const control = new AbortController()
    current.current = control
    setRunning(true)
    setError(null)
    try {
      await job(control.signal)
    } catch (e) {
      if (!control.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (!control.signal.aborted) setRunning(false)
    }
  }, [])
  return { running, error, run }
}

/** One question with one answer. */
export function useAnswer<T>(url: string, method = 'POST') {
  const [data, setData] = useState<T | null>(null)
  const { running, error, run } = useJob()
  const ask = useCallback(
    () =>
      run(async (signal) => {
        const answer = (await (await request(url, method, signal)).json()) as T
        if (!signal.aborted) setData(answer)
      }),
    [url, method, run],
  )
  return { data, running, error, ask }
}

/** A live run: events are added as the server sends them. */
export function useLiveRun(url: string) {
  const [events, setEvents] = useState<RunEvent[]>([])
  const { running, error, run } = useJob()
  const start = useCallback(
    (option: string | null) =>
      run(async (signal) => {
        setEvents([])
        const response = await request(url, 'POST', signal, { option })
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
        let rest = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done || signal.aborted) return
          const lines = (rest + value).split('\n')
          rest = lines.pop()!
          for (const line of lines) {
            const event = JSON.parse(line)
            if (event.type === 'error') throw new Error(event.message)
            setEvents((before) => [...before, event])
          }
        }
      }),
    [url, run],
  )
  return { events, running, error, start }
}
