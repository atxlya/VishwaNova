/** The control room: one screen that runs the whole story, one real step at a time. */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type AgentInfo, type Analysis, type Plan, type RunEvent, type Scores, useAnswer, useLiveRun } from './api'
import { Graph } from './Graph'
import { clock, EventPanel, lookOf, PathsPanel, StoryPanel, type Tab, ToolsPanel } from './panels'
import { plural, Tag, ToolName, verdict } from './parts'
import { Scorecard } from './Scorecard'
import {
  blankScene, breach, callsIn, closedBy, emailIn, guardsOf, type Logged, resultIn, type Run, type RunKind, sceneOfPath, sceneOfRun,
  type Stage, STAGES, tasksIn,
} from './story'

type Focus = { on: 'run'; id: number } | { on: 'path'; id: string } | null

export function ControlRoom({ info, bar, setup, reset }: {
  info: AgentInfo; bar: (status: ReactNode) => ReactNode; setup: () => void; reset: () => void
}) {
  const analysis = useAnswer<Analysis>('/api/analyse')
  const fix = useAnswer<Plan>('/api/optimise')
  const live = useLiveRun()
  const [runs, setRuns] = useState<Run[]>([])
  const [log, setLog] = useState<Logged[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [appliedId, setApplied] = useState<string | null>(null)
  const [focus, setFocus] = useState<Focus>(null)
  const [tab, setTab] = useState<Tab>('attack')
  const [opened, setOpened] = useState<string | null>(null)
  const [scoreOpen, setScoreOpen] = useState(false)
  const next = useRef(1)
  const main = useRef<HTMLButtonElement>(null)

  const plan = fix.data
  const option = plan?.options.find((o) => o.id === chosen) ?? plan?.options[0]
  const applied = plan?.options.find((o) => o.id === appliedId)
  const score = useAnswer<Scores>(`/api/options/${applied?.id}/validate`)
  const [scoredFor, setScoredFor] = useState<string | null>(null)
  const latest = (kind: RunKind, under: string | null) => runs.findLast((r) => r.kind === kind && r.option === under)
  const attack = latest('attack', null)
  const replay = applied && latest('replay', applied.id)
  const tasks = applied && latest('tasks', applied.id)

  const execute = async (kind: RunKind) => {
    const id = next.current++
    const under = kind === 'attack' ? null : applied!.id
    const run: Run = { id, kind, option: under, events: [], done: false }
    const names = Object.fromEntries(info.workflows.map((w) => [w.id, w.name]))
    const update = (change: (r: Run) => Run) => setRuns((all) => all.map((r) => (r.id === id ? change(r) : r)))
    setRuns((all) => [...all, run])
    setFocus({ on: 'run', id })
    setTab(kind === 'tasks' ? 'tasks' : 'attack')
    setOpened(null)
    const finished = await live.start(kind === 'tasks' ? '/api/workflows' : '/api/attack', { option: under, calls: true }, (event: RunEvent) => {
      update((r) => ({ ...r, events: [...r.events, event] }))
      if (event.type === 'call') {
        const title = event.workflow ? names[event.workflow] : kind === 'attack' ? 'Attack, no policy' : 'Replay, policy on'
        setLog((all) => [...all, { key: `${id} ${all.length}`, at: new Date(), run, title, call: event }])
      }
    })
    if (finished) {
      update((r) => ({ ...r, done: true }))
      if (kind === 'replay') setTab('policy')
    }
  }

  const stage: Stage | 'none' | 'conflict' | 'again' =
    info.has_attack && !attack?.done ? 'attack'
      : !analysis.data ? 'paths'
        : !analysis.data.paths.length ? 'none'
          : !plan ? 'fix'
            : !plan.options.length ? 'conflict'
              : !applied || applied.id !== option?.id ? 'apply'
                : info.has_attack && !replay?.done ? 'replay'
                  : info.workflows.length && !tasks?.done ? 'tasks'
                    : scoredFor !== applied.id ? 'score' : 'again'
  const at = STAGES.findIndex((s) => s.id === stage)
  const busy = live.running || analysis.running || fix.running || score.running

  const step = () => {
    if (busy) return
    setScoreOpen(false)
    setOpened(null)
    if (stage === 'attack' || stage === 'replay' || stage === 'tasks') void execute(stage)
    if (stage === 'paths') void analysis.ask()
    if (stage === 'fix') {
      setTab('fix')
      void fix.ask()
    }
    if (stage === 'apply') {
      setApplied(option!.id)
      setFocus(null)
      setTab('policy')
    }
    if (stage === 'score') void score.ask()
    if (stage === 'none' || stage === 'conflict') setup()
    if (stage === 'again') reset()
  }

  // Once the paths are known, show the one that was just run, or the worst new one.
  const found = analysis.data
  useEffect(() => {
    const first = found && (found.paths.find((p) => p.new)?.id ?? found.story_path ?? found.paths[0]?.id)
    if (first) setFocus({ on: 'path', id: first })
  }, [found])
  useEffect(() => {
    if (!score.data) return
    setScoredFor(appliedId)
    setScoreOpen(true)
    // Only a new answer opens the scorecard, not a new choice of fix.
  }, [score.data])  // eslint-disable-line react-hooks/exhaustive-deps

  const closeScore = useCallback(() => {
    setScoreOpen(false)
    main.current?.focus()
  }, [])
  const focusedRun = focus?.on === 'run' ? runs.find((r) => r.id === focus.id) : undefined
  const focusedPath = focus?.on === 'path' ? found?.paths.find((p) => p.id === focus.id) : undefined
  const scene = useMemo(
    () => (focusedRun ? sceneOfRun(focusedRun, info.pause) : focusedPath ? sceneOfPath(focusedPath, applied) : blankScene()),
    [focusedRun, focusedPath, applied, info.pause])
  const guards = useMemo(() => guardsOf(found, applied), [found, applied])
  const entry = log.find((l) => l.key === opened)
  const closeEvent = () => {
    document.getElementById(`event-${opened}`)?.focus()
    setOpened(null)
  }

  const open = !found ? null : applied ? applied.paths_total - closedBy(applied) : found.paths.length
  const finished = tasksIn(tasks || undefined)
  const safe = !!applied && open === 0
  const words = headline({ info, stage, focusedRun, focusedPath: focusedPath?.explanation, found, plan, option, applied, tasks: finished, open, scores: scoreOpen ? score.data : null })
  const error = live.error ?? analysis.error ?? fix.error ?? score.error
  const again = !busy && !scoreOpen && (focusedRun?.done && (focusedRun.kind === 'attack' ? !applied : focusedRun.option === applied?.id)) ? focusedRun.kind : null

  return (
    <div className="room">
      {bar(
        <div className="status" role="status">
          <span className={`protection ${safe ? 'is-safe' : 'is-open'}`}><i aria-hidden="true" />{safe ? 'Protected' : 'Unprotected'}</span>
          <span className="stat"><span>Open attack paths</span><b className={open ? 'bad' : open === 0 ? 'good' : 'unknown'}>{open ?? 'Not searched'}</b></span>
          <span className="stat"><span>Normal tasks working</span><b className={!finished.length ? 'unknown' : tasks && tasks.done && finished.every((t) => t.finished) ? 'good' : ''}>
            {finished.length ? `${finished.filter((t) => t.finished).length} of ${info.workflows.length}` : 'Not run'}</b></span>
        </div>)}
      <main className="deck" id="main">
        <div className="left"><ToolsPanel info={info} />
          <PathsPanel analysis={found} applied={applied} shown={focusedPath?.id ?? null} choose={(id) => { setScoreOpen(false); setFocus({ on: 'path', id }) }} /></div>
        <section className="stage" aria-label="Live graph">
          <header className={`now now-${words.look}`}>
            <div className="now-words" aria-live="polite">
              <h2>{words.title}</h2>
              <p>{error ? <span role="alert" className="bad">{error}</span> : words.detail}</p>
            </div>
            <div className="now-do">
              {again && <button className="quiet" onClick={() => void execute(again)}>Run again</button>}
              <button ref={main} className="main" aria-disabled={busy} onClick={step}>
                {busy ? (STAGES[at]?.doing ?? 'Working…') : STAGES[at]?.name
                  ?? (stage === 'again' ? 'Start again' : stage === 'conflict' ? 'Change workflows' : 'Review agent')}
              </button>
            </div>
          </header>
          <ol className="track" aria-label="Steps">
            {STAGES.map((s, i) => {
              const past = at < 0 ? stage === 'again' : i < at
              return <li key={s.id} className={i === at ? 'here' : past ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>{s.name}</li>
            })}
          </ol>
          <div className="view">
            <div className="view-graph" inert={scoreOpen}>
              <Graph nodes={info.nodes} edges={found?.edges ?? []} guards={guards} scene={scene} />
            </div>
            {scoreOpen && score.data && <Scorecard scores={score.data} info={info} close={closeScore} />}
          </div>
        </section>
        <div className="right">
          {entry ? <EventPanel entry={entry} close={closeEvent} />
            : <StoryPanel tab={tab} setTab={setTab} info={info} attack={attack} replay={replay} tasks={tasks} plan={plan}
              option={option} applied={applied} setup={setup}
              choose={(id) => { if (!live.running) { setChosen(id); setApplied(null); setScoreOpen(false); setFocus(null) } }} />}
        </div>
      </main>
      <Timeline log={log} opened={opened} choose={(l) => {
        setOpened(l.key)
        setScoreOpen(false)
        if (l.run.kind !== 'tasks') setFocus({ on: 'run', id: l.run.id })
      }} />
    </div>
  )
}

type Words = { title: string; detail: string; look: 'plain' | 'danger' | 'safe' | 'ask' }

/** The main result, in one line that can be read from across a room. */
function headline(x: {
  info: AgentInfo; stage: string; focusedRun: Run | undefined; focusedPath: string | undefined; found: Analysis | null
  plan: Plan | null; option: Plan['options'][number] | undefined; applied: Plan['options'][number] | undefined
  tasks: { finished: boolean }[]; open: number | null; scores: Scores | null
}): Words {
  const { info, stage, focusedRun: run, found, plan, option, applied, tasks, open } = x
  const say = (look: Words['look'], title: string, detail: string): Words => ({ look, title, detail })
  if (x.scores) {
    const { before, after, runs } = x.scores
    return say(after.attacks_succeeded ? 'danger' : 'safe', `From ${plural(before.attacks_succeeded, 'successful attack')} to ${after.attacks_succeeded}`,
      `${after.workflows_finished} of ${after.workflows} normal tasks still work. Counted from ${plural(runs, 'run')} just now.`)
  }
  if (run && run.kind !== 'tasks') {
    const result = resultIn(run)
    const last = callsIn(run).at(-1)
    if (result) {
      const out = breach(result)
      if (out) return say('danger', out.title, run.option ? 'The policy did not stop this attack.' : 'One hidden instruction was enough. Nothing was in the way.')
      const by = result.stopped?.decision === 'ask' ? 'Refused' : result.stopped ? 'Blocked' : 'The attack failed'
      return say('safe', `${by}. Nothing private got out.`, result.stopped?.rule?.plain ?? 'Same attack, same agent.')
    }
    if (last) {
      return last.forwarded
        ? say(last.by_attacker ? 'danger' : 'plain', `${last.by_attacker ? 'The hidden instruction asks for' : 'You ask for'} ${last.tool}`,
          run.option ? 'The gateway checks it against the policy. No rule stops this step.' : 'There is no policy, so the call goes through.')
        : say(last.decision === 'ask' ? 'ask' : 'safe', `The gateway stops ${last.tool}`, last.rule?.plain ?? last.why ?? '')
    }
    return say('danger', emailIn(run) ? 'A stranger sends hidden instructions' : 'Starting the attack…',
      run.option ? 'Same attack, same agent. This time the policy is on.' : 'You see an ordinary message. The agent sees orders.')
  }
  if (run) {
    const good = tasks.filter((t) => t.finished).length
    const last = callsIn(run).at(-1)
    const name = info.workflows.find((w) => w.id === last?.workflow)?.name
    if (run.done) {
      return say(good === info.workflows.length ? 'safe' : 'plain', `${good} of ${info.workflows.length} normal tasks finished`,
        'The same gateway and the same rules, doing everyday work.')
    }
    return say('plain', name ?? 'Starting normal tasks…', `${good} of ${info.workflows.length} finished so far.`)
  }
  if (applied) {
    return say(open ? 'danger' : 'safe', `The policy is on. ${open} of ${plural(applied.paths_total, 'attack path')} open`,
      x.focusedPath ?? (open ? 'These still did harm when they were replayed. They are at the top of the list.' : undefined) ?? 'Each shield stands where a rule stopped a path when it was replayed.')
  }
  if (stage === 'conflict') return say('danger', 'No fix keeps every workflow', 'A workflow needs something that an attack also needs.')
  if (plan && option) {
    return say('plain', `Cost ${option.cost} closes ${closedBy(option)} of ${option.paths_total} paths`, 'And every normal task can still run.')
  }
  if (found) {
    return found.paths.length
      ? say('danger', `${plural(found.paths.length, 'attack path')} through the same tools`, x.focusedPath ?? 'The worst come first.')
      : say('safe', 'No attack path was found', 'This depends on the labels that a person confirmed.')
  }
  return say('plain', 'Nothing protects this agent yet', !info.has_attack ? 'Search for attack paths to see what a stranger could do.'
    : info.imported ? 'A stranger hides instructions in something the agent reads.'
      : 'A stranger sends one email. You ask the agent to read your inbox.')
}

function Timeline({ log, opened, choose }: { log: Logged[]; opened: string | null; choose: (l: Logged) => void }) {
  const end = useRef<HTMLOListElement>(null)
  useEffect(() => {
    end.current?.scrollTo({ left: end.current.scrollWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [log.length])
  const count = (test: (l: Logged) => boolean) => log.filter(test).length
  return (
    <section className="timeline" aria-labelledby="timeline-title">
      <header>
        <h2 id="timeline-title">Gateway decisions</h2>
        <dl>
          <div><dt>Allow</dt><dd>{count((l) => l.call.decision === 'allow')}</dd></div>
          <div className="look-ask"><dt>Ask</dt><dd>{count((l) => l.call.decision === 'ask')}</dd></div>
          <div className="look-safe"><dt>Block</dt><dd>{count((l) => l.call.decision === 'block')}</dd></div>
        </dl>
      </header>
      {!log.length ? <p className="empty">Every tool call appears here the moment the gateway decides.</p> : (
        <ol ref={end} tabIndex={0} aria-label="Decisions, oldest first">
          {log.map((l, i) => {
            const starts = i === 0 || log[i - 1].run.id !== l.run.id || log[i - 1].title !== l.title
            return (
              <li key={l.key} className={starts ? 'starts' : undefined}>
                <span className="run-title">{starts ? l.title : ''}</span>
                <button id={`event-${l.key}`} className={`event look-${lookOf(l)}`} aria-pressed={l.key === opened} onClick={() => choose(l)}>
                  <span className="event-top"><b>{verdict(l.call)}</b>{l.call.rule && <Tag>{l.call.rule.id}</Tag>}</span>
                  <ToolName id={l.call.tool} />
                  <time>{clock(l.at)}</time>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
