import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

export type Label = 'untrusted_source' | 'private_data' | 'sends_out' | 'destructive'
export type Destination = { args: string[]; kind: 'email' | 'web_host' | 'text' }
export type Tool = {
  id: string
  description: string
  labels: Label[]
  label_status: string
  // Only for an imported agent
  suggestions: { label: Label; suggested: boolean; confidence: number; reason: string }[]
  suggested_by: string
  warning: string | null
  new: boolean
  args: { name: string; can_be_checked: boolean }[]
  hides_address: boolean
  destination: Destination | null
  suggested_destination: Destination | null
}
export type TrustedList = { name: string; kind: Destination['kind']; values: string[] }
export type AgentInfo = {
  id: string
  imported: boolean
  tools: Tool[]
  workflows: { id: string; name: string; unattended: boolean; steps: { tool: string; reaches: string | null }[] }[]
  controls: (Control & { cost_basis: string })[]
  lists: TrustedList[]
}
export type Agents = { example: string; imported: string[]; labels_by: string }
export type ImportResult = { id: string; note: string | null }

export type Path = { id: string; steps: string[]; nodes: string[]; risk: number; explanation: string; score_basis: string; new: boolean }
export type GraphNode = { id: string; tool: string; column: 'source' | 'private' | 'exit'; labels: Label[] }
export type Analysis = {
  paths: Path[]
  story_path: string | null
  added_tools: string[]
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
export type Conflicts = {
  paths: { id: string; explanation: string; fixes: { control: Control; breaks: string[] }[] }[]
  workflows: { id: string; name: string; enough: boolean }[]
}
export type Plan = { rounds: Round[]; options: Option[]; exact: boolean; conflicts: Conflicts | null }

export type Decision = {
  tool: string
  decision: 'allow' | 'ask' | 'block'
  forwarded: boolean
  rule: Control | null
  why: string | null
}
export type EmailEvent = { type: 'email'; source: string | null; from: string; subject: string; visible: string; hidden: string }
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
  lost: string[]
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
export type Scores = { runs: number; generated: boolean; before: Totals; after: Totals }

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
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({ detail: null }))
    throw new Error(typeof detail === 'string' ? detail : `The server could not do that (error ${response.status}).`)
  }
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

/** The imported agent the page is about, or null for the one the dashboard was started with. */
export const AgentContext = createContext<string | null>(null)

/** The same address, asking about that agent. */
export function useAgentUrl(url: string): string {
  const agent = useContext(AgentContext)
  return agent === null ? url : `${url}?agent=${encodeURIComponent(agent)}`
}

/** Sends one change and hands over the server's answer. */
export function useChange<T>() {
  const { running, error, run } = useJob()
  const send = useCallback(
    (url: string, method: string, body: unknown, done: (answer: T) => void) =>
      run(async (signal) => {
        const answer = (await (await request(url, method, signal, body)).json()) as T
        if (!signal.aborted) done(answer)
      }),
    [run],
  )
  return { running, error, send }
}

/** One question with one answer. */
export function useAnswer<T>(path: string, method = 'POST') {
  const url = useAgentUrl(path)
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
export function useLiveRun(path: string) {
  const url = useAgentUrl(path)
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
