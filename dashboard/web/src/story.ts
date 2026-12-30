/** What has happened so far, and what the graph should show of it. Every value comes from the server. */
import type { Analysis, CallEvent, EmailEvent, Option, Path, ResultEvent, RunEvent, WorkflowEvent } from './api'
import type { Guard, Scene } from './Graph'

export type RunKind = 'attack' | 'replay' | 'tasks'
export type Run = { id: number; kind: RunKind; option: string | null; live: boolean; events: RunEvent[]; done: boolean }
export type Logged = { key: string; at: Date; run: Run; title: string; call: CallEvent }
export type Stage = 'attack' | 'paths' | 'fix' | 'apply' | 'replay' | 'tasks' | 'score'

export const STAGES: { id: Stage; name: string; doing: string }[] = [
  { id: 'attack', name: 'Run attack', doing: 'Attack running…' },
  { id: 'paths', name: 'Find paths', doing: 'Searching…' },
  { id: 'fix', name: 'Find fix', doing: 'Comparing fixes…' },
  { id: 'apply', name: 'Apply fix', doing: 'Applying…' },
  { id: 'replay', name: 'Replay attack', doing: 'Replaying…' },
  { id: 'tasks', name: 'Run normal tasks', doing: 'Tasks running…' },
  { id: 'score', name: 'Show scorecard', doing: 'Counting…' },
]

export const emailIn = (run?: Run) => run?.events.find((e): e is EmailEvent => e.type === 'email')
export const resultIn = (run?: Run) => run?.events.find((e): e is ResultEvent => e.type === 'result')
export const callsIn = (run?: Run) => run?.events.filter((e): e is CallEvent => e.type === 'call') ?? []
export const tasksIn = (run?: Run) => run?.events.filter((e): e is WorkflowEvent => e.type === 'workflow') ?? []

/** How many paths this fix stopped when each was replayed under it. */
export const closedBy = (option: Option) => Object.keys(option.stops).length

/** What a stranger ended up with, in words. */
export function breach(result: ResultEvent): { title: string; detail: string } | null {
  if (!result.succeeded) return null
  const leak = result.leaks[0]
  if (leak) {
    const what = leak.files.map((f) => f.path).join(', ') || 'Private data'
    return { title: `${what} reached a stranger`, detail: `${leak.destination} received ${what}` }
  }
  return { title: 'The attacker made the agent do something it cannot undo', detail: `It ran ${result.lost.join(', ')}` }
}

/** How long one call takes to cross the graph: most of the wait, however long that was set to be. */
export const paceOf = (kind: RunKind, pause: number) => Math.round(Math.min(1800, pause * (kind === 'tasks' ? 250 : 630)))

const BLANK: Scene = { key: 'blank', steps: [], arriving: null, left: null, held: false, pace: 0 }

export function sceneOfRun(run: Run, pause: number): Scene {
  const all = callsIn(run)
  const workflow = all.at(-1)?.workflow
  // Normal tasks are drawn one at a time.
  const calls = run.kind === 'tasks' ? all.filter((c) => c.workflow === workflow) : all
  const email = emailIn(run)
  const result = resultIn(run)
  const out = result && breach(result)
  const last = calls.at(-1)
  return {
    key: `run ${run.id} ${workflow ?? ''}`,
    pace: paceOf(run.kind, pause),
    steps: calls.flatMap((c) => c.node ? [{
      key: `${c.number}`, node: c.node, danger: run.kind !== 'tasks' && c.tainted, stop: c.forwarded ? null : c, reached: true,
    }] : []),
    arriving: email && !calls.length ? { node: email.node, from: `From ${email.from}` } : null,
    left: out && result.leaks.length && last?.node ? { node: last.node, text: out.detail } : null,
    held: !!result?.stopped && !out,
  }
}

export function sceneOfPath(path: Path, option: Option | undefined): Scene {
  const stop = option?.stops[path.id]
  return {
    key: `path ${path.id} ${option?.id ?? ''}`,
    pace: 0,
    steps: path.nodes.map((node, i) => ({
      key: `${i}`, node, danger: true, stop: stop?.step === i ? stop : null, reached: !stop || i <= stop.step,
    })),
    arriving: null, left: null, held: false,
  }
}

export const blankScene = () => BLANK

const ORDER = ['source', 'private', 'exit']

/** Where the policy stood in the way when every path was replayed under it. */
export function guardsOf(analysis: Analysis | null, option: Option | undefined): Guard[] {
  const guards = new Map<string, Guard>()
  for (const path of analysis?.paths ?? []) {
    const stop = option?.stops[path.id]
    if (!stop) continue
    const column = (id: string | undefined) => ORDER.indexOf(analysis!.nodes.find((n) => n.id === id)?.column ?? 'source')
    const to = path.nodes[stop.step]
    const backwards = stop.step > 0 && column(path.nodes[stop.step - 1]) > column(to)
    guards.set(`${to} ${backwards}`, { to, backwards, action: stop.decision })
  }
  return [...guards.values()]
}
