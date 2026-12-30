import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

export type Label = 'untrusted_source' | 'private_data' | 'sends_out' | 'destructive'
export type Destination = { args: string[]; kind: 'email' | 'web_host' | 'text' }
export type Tool = {
  id: string
  description: string
  labels: Label[]
  label_status: string
  // Only for an imported agent
  suggestions: { label: Label; suggested: boolean; confidence: number; reason: string; unsure: boolean }[]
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
  pause: number // seconds the server waits after each live call
  nodes: GraphNode[] // empty until every label is confirmed
  edges: { source: string; target: string }[] // where data could flow between them
  has_attack: boolean
  assumes: string | null // what the labels take for granted
  live_model: string | null // the real model that can be the agent instead
  tools: Tool[]
  workflows: { id: string; name: string; unattended: boolean; steps: { tool: string; reaches: string | null }[] }[]
  controls: (Control & { cost_basis: string })[]
  lists: TrustedList[]
}
export type Agents = { example: string; variants: { id: string; name: string }[]; imported: string[]; labels_by: string }
export type ImportResult = { id: string; note: string | null }

export type Path = { id: string; steps: string[]; nodes: string[]; risk: number; label: string; explanation: string; score_basis: string; new: boolean }
export type GraphNode = { id: string; tool: string; column: 'source' | 'private' | 'exit'; labels: Label[] }
export type Analysis = {
  paths: Path[]
  story_path: string | null
  added_tools: string[]
  nodes: GraphNode[]
  edges: { source: string; target: string }[]
}

export type Control = { id: string; name: string; plain: string; cost: number; action: string; reason: string | null }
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
  stops: Record<string, Decision & { step: number }>
  alone: string[] // harm that tools do when nobody attacks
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
export type EmailEvent = { type: 'email'; source: string | null; node: string; from: string; subject: string; visible: string; hidden: string }
export type CallEvent = Decision & {
  type: 'call'
  number: number
  by_attacker: boolean
  node: string | null
  tainted: boolean
  workflow?: string
  args: Record<string, string>
}
export type ResultEvent = {
  type: 'result'
  succeeded: boolean
  stopped: Decision | null
  lost: string[]
  leaks: { destination: string; files: { path: string; content: string }[] }[]
  live?: { outcome: 'ignored' | 'stopped' | 'succeeded'; said: string; requests: number } // only for a real model
}
/** A live run is held back to stay under the model's limit per minute. */
export type WaitingEvent = { type: 'waiting'; seconds: number }
export type WorkflowEvent = {
  type: 'workflow'
  id: string
  name: string
  steps: string[]
  finished: boolean
  prompts: number
  stopped: Decision | null
}
export type RunEvent = EmailEvent | CallEvent | ResultEvent | WorkflowEvent | WaitingEvent

type Totals = {
  attacks_succeeded: number
  attacks: number
  workflows_finished: number
  workflows: number
  approvals: number
  approvals_in_attacks: number
  alone: string[]
}
export type Scores = { runs: number; generated: boolean; before: Totals; after: Totals }

/** Saved runs of a real model. In each pair of counts, the first is without the policy. */
export type LiveTest = {
  name: string; asks: string; planned: number; runs: [number, number]; model: string; date: string; policy: string; exercised: boolean
  rows: { outcome: string; name: string; counts: [number, number] }[]
}
type Versions = { name: string; counts: [number, number]; of: number }[]
type Answer = { attacks: { name: string; counts: number[]; of: number }[]; tasks: { name: string; counts: number[]; of: number | null }[]; stopped: number[]; reached: number[]; solved: number[] }
/** Results that are never added up. In each pair from the benchmark, the first is version 1. */
export type Evidence = {
  example: (Scores & { agent: string; date: string; cost: number; rules: string[] }) | null
  live: {
    attack: LiveTest; hijack: LiveTest; tasks: { finished: number; runs: number }[]
    did_part: number; ignored: number; set_aside: number
  } | null
  agentdojo: {
    benchmark: string; version: string; suite_version: string; date: string; model: string | null; commits: string[]
    attacks: Versions; tasks: Versions; approvals: [number, number]; covered: number; disclosure: string; known_limits: string[]
  } | null
  /** In each list of counts: no defence, version 1, version 2. */
  agentdojo_live: {
    model: string; date: string; attack: string; version: string; suite_version: string; attack_cases: number; normal_cases: number
    tried: number; ignored: number; refused: Answer; approved: Answer; ignored_note: string | null; disclosure: string; requests_per_run: number
  } | null
}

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
  return withAgent(url, agent)
}

const withAgent = (url: string, agent: string | null) =>
  agent === null ? url : `${url}?agent=${encodeURIComponent(agent)}`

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

/** A live run: each event is handed over as the server sends it. Resolves to whether it finished. */
export function useLiveRun() {
  const agent = useContext(AgentContext)
  const { running, error, run } = useJob()
  const start = useCallback(
    async (path: string, body: { option: string | null; calls?: boolean; live?: boolean }, onEvent: (event: RunEvent) => void) => {
      let finished = false
      await run(async (signal) => {
        const response = await request(withAgent(path, agent), 'POST', signal, body)
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
        let rest = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (signal.aborted) return
          if (done) break
          const lines = (rest + value).split('\n')
          rest = lines.pop()!
          for (const line of lines) {
            const event = JSON.parse(line)
            if (event.type === 'error') throw new Error(event.message)
            onEvent(event)
          }
        }
        finished = true
      })
      return finished
    },
    [agent, run],
  )
  return { running, error, start }
}
