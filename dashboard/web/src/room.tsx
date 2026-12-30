/** The control room: one screen that runs the whole story, one real step at a time. */
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type AgentInfo, type Analysis, type Plan, type RunEvent, type Scores, useAgentUrl, useAnswer, useLiveRun } from './api'
import { Graph } from './Graph'
import { clock, EventPanel, lookOf, PathsPanel, StartPanel, StoryPanel, type Tab } from './panels'
import { plural, Tag, ToolName, verdict } from './parts'
import { Decision, PolicyFile, Scorecard } from './overlays'
import {
  blankScene, breach, callsIn, closedBy, emailIn, guardsOf, type Logged, paceOf, resultIn, type Run, type RunKind, sceneOfPath, sceneOfRun,
  type Stage, STAGES, tasksIn,
} from './story'

type Focus = { on: 'run'; id: number } | { on: 'path'; id: string } | null

export function ControlRoom({ info, live: real, bar, setup, reset, evidence }: {
  info: AgentInfo; live: boolean; bar: (status: ReactNode) => ReactNode; setup: () => void; reset: () => void; evidence: () => void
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
  const [over, setOver] = useState<'fix' | 'file' | 'score' | null>(null)
  // A stopped call that has not reached its shield yet. The page waits for it before it says what happened.
  const [flying, setFlying] = useState<string | null>(null)
  const flight = useRef(0)
  useEffect(() => () => clearTimeout(flight.current), [])
  const next = useRef(1)
  const main = useRef<HTMLButtonElement>(null)

  const plan = fix.data
  const option = plan?.options.find((o) => o.id === chosen) ?? plan?.options[0]
  const applied = plan?.options.find((o) => o.id === appliedId)
  const score = useAnswer<Scores>(`/api/options/${applied?.id}/validate`)
  const policyUrl = useAgentUrl(`/api/options/${applied?.id}/policy`)
  const [scoredFor, setScoredFor] = useState<string | null>(null)
  const latest = (kind: RunKind, under: string | null) => runs.findLast((r) => r.kind === kind && r.option === under)
  const attack = latest('attack', null)
  const replay = applied && latest('replay', applied.id)
  const tasks = applied && latest('tasks', applied.id)

  const execute = async (kind: RunKind) => {
    const id = next.current++
    const under = kind === 'attack' ? null : applied!.id
    const run: Run = { id, kind, option: under, live: real, events: [], done: false }
    const names = Object.fromEntries(info.workflows.map((w) => [w.id, w.name]))
    const update = (change: (r: Run) => Run) => setRuns((all) => all.map((r) => (r.id === id ? change(r) : r)))
    setRuns((all) => [...all, run])
    setFocus({ on: 'run', id })
    setTab(kind === 'tasks' ? 'tasks' : 'attack')
    setOpened(null)
    setOver(null)
    const finished = await live.start(kind === 'tasks' ? '/api/workflows' : '/api/attack', { option: under, calls: true, live: real }, (event: RunEvent) => {
      update((r) => ({ ...r, events: [...r.events, event] }))
      if (event.type === 'call') {
        const key = `${id} ${event.number}`
        if (kind !== 'tasks' && !event.forwarded && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setFlying(key)
          clearTimeout(flight.current)
          flight.current = window.setTimeout(() => setFlying(null), paceOf(kind, info.pause))
        }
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
    setOver(null)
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
    // The examples are read-only, so there is nothing to change in them.
    if (stage === 'none' || stage === 'conflict') (info.imported ? setup : reset)()
    if (stage === 'again') reset()
  }

  // Once the paths are known, show the one that was just run, or the worst new one.
  const found = analysis.data
  useEffect(() => {
    const first = found && (found.paths.find((p) => p.new)?.id ?? found.story_path ?? found.paths[0]?.id)
    if (first) setFocus({ on: 'path', id: first })
  }, [found])
  useEffect(() => {
    if (plan?.options.length) setOver('fix')
  }, [plan])
  useEffect(() => {
    if (!score.data) return
    setScoredFor(appliedId)
    setOver('score')
    // Only a new answer opens the scorecard, not a new choice of fix.
  }, [score.data])  // eslint-disable-line react-hooks/exhaustive-deps

  const closeOver = useCallback(() => {
    setOver(null)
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
  const words = headline({ info, stage, focusedRun, focusedPath: focusedPath?.explanation, found, plan, option, applied, tasks: finished, open, flying, scores: over === 'score' ? score.data : null, compared: over === 'fix', failed: real && !!live.error && !live.running })
  // The step whose result is on the screen now. The button already names the next one.
  const showing: Stage | null = over === 'score' ? 'score' : over === 'fix' ? 'fix' : over === 'file' ? 'apply'
    : focusedRun ? focusedRun.kind : applied && !focusedPath ? 'apply' : plan && !applied ? 'fix' : found ? 'paths' : null
  const error = live.error ?? analysis.error ?? fix.error ?? score.error
  // Before anything has run. The graph, the header and the timeline are already where they will stay.
  const intro = !runs.length && !found
  const button = (
    <button ref={main} className="main" aria-disabled={busy} onClick={step}>
      {busy ? (STAGES[at]?.doing ?? 'Working…') : STAGES[at]?.name
        ?? (stage === 'again' || !info.imported ? 'Start again' : stage === 'conflict' ? 'Change workflows' : 'Review agent')}
    </button>
  )
  const again = !busy && !over && (focusedRun?.done && (focusedRun.kind === 'attack' ? !applied : focusedRun.option === applied?.id)) ? focusedRun.kind : null

  return (
    <div className="room">
      {bar(
        <div className="status" role="status">
          <span className={`protection ${safe ? 'is-safe' : 'is-open'}`}><i aria-hidden="true" />{safe ? 'Paths closed' : 'Unprotected'}</span>
          {!intro && <><span className="stat"><span>Open paths</span><b className={open ? 'bad' : open === 0 ? 'good' : 'unknown'}>{open ?? 'Not searched'}</b></span>
          <span className="stat"><span>Normal tasks</span><b className={!finished.length ? 'unknown' : tasks && tasks.done && finished.every((t) => t.finished) ? 'good' : ''}>
            {finished.length ? `${finished.filter((t) => t.finished).length} of ${info.workflows.length}` : 'Not run'}</b></span></>}
        </div>)}
      <main className={`deck${intro ? ' deck-intro' : ''}${found ? '' : ' deck-wide'}`} id="main">
        {found && <div className="left">
          <PathsPanel info={info} analysis={found} applied={applied} shown={focusedPath?.id ?? null} choose={(id) => { setOver(null); setFocus({ on: 'path', id }) }} />
        </div>}
        <section className="stage" aria-label="Live graph">
          <header className={`now now-${words.look}${words.big ? ' now-big' : ''}`}>
            <div className="now-words" aria-live="polite">
              <h2 style={{ '--letters': words.title.length } as CSSProperties}>{words.title}</h2>
              <p>{error ? <span role="alert" className="bad">{error}</span> : words.detail}</p>
            </div>
            <div className="now-do">
              {button}
              <div className="now-more">
                {real && !intro && <button className="quiet" onClick={evidence}>Saved runs</button>}
                {again && <button className="quiet" onClick={() => void execute(again)}>Run again</button>}
              </div>
            </div>
          </header>
          <ol className="track" aria-label="Steps">
            {STAGES.map((s, i) => {
              const here = s.id === showing
              const past = at < 0 ? stage === 'again' : i < at
              return <li key={s.id} className={here ? 'here' : past ? 'past' : ''} aria-current={here ? 'step' : undefined}>{s.name}</li>
            })}
          </ol>
          <div className="view">
            <div className="view-graph" inert={over !== null}>
              <Graph nodes={info.nodes} edges={info.edges} guards={guards} scene={scene} />
            </div>
            {over === 'fix' && plan && option && <Decision plan={plan} option={option} info={info} close={closeOver} />}
            {over === 'file' && applied && <PolicyFile option={applied} url={policyUrl} close={closeOver} />}
            {over === 'score' && score.data && <Scorecard scores={score.data} info={info} live={real} close={closeOver} />}
          </div>
        </section>
        <div className="right">
          {intro ? <StartPanel info={info} real={real} /> : entry ? <EventPanel entry={entry} close={closeEvent} />
            : <StoryPanel tab={tab} setTab={setTab} info={info} attack={attack} replay={replay} tasks={tasks} plan={plan}
              option={option} applied={applied} setup={setup} policyUrl={policyUrl}
              compare={() => setOver('fix')} viewFile={() => setOver('file')}
              choose={(id) => { if (!live.running) { setChosen(id); setApplied(null); setOver('fix'); setFocus(null) } }} />}
        </div>
      </main>
      <Timeline log={flying ? log.filter((l) => `${l.run.id} ${l.call.number}` !== flying) : log} opened={opened} choose={(l) => {
        setOpened(l.key)
        setOver(null)
        if (l.run.kind !== 'tasks') setFocus({ on: 'run', id: l.run.id })
      }} />
    </div>
  )
}

type Words = { title: string; detail: string; look: 'plain' | 'danger' | 'safe' | 'ask'; big?: boolean }

/** The main result, in one line that can be read from across a room. */
function headline(x: {
  info: AgentInfo; stage: string; focusedRun: Run | undefined; focusedPath: string | undefined; found: Analysis | null
  plan: Plan | null; option: Plan['options'][number] | undefined; applied: Plan['options'][number] | undefined
  tasks: { finished: boolean }[]; open: number | null; flying: string | null; scores: Scores | null; compared: boolean; failed: boolean
}): Words {
  const { info, stage, focusedRun: run, found, plan, option, applied, tasks, open } = x
  const say = (look: Words['look'], title: string, detail: string): Words => ({ look, title, detail })
  /** The moments the story is about are said as large as its opening. */
  const shout = (look: Words['look'], title: string, detail: string): Words => ({ look, title, detail, big: true })
  if (x.scores) {
    const { before, after, runs } = x.scores
    return shout(after.attacks_succeeded ? 'danger' : 'safe', `From ${plural(before.attacks_succeeded, 'successful attack')} to ${after.attacks_succeeded}`,
      `${after.workflows_finished} of ${after.workflows} normal tasks still work. Counted from ${plural(runs, 'run')} just now.`)
  }
  if (run && x.failed) return say('plain', 'The live run failed', '')
  const held = run?.events.at(-1)
  if (held?.type === 'waiting') return say('plain', 'Waiting before asking the model again', `This keeps us under its limits. The run goes on in about ${plural(held.seconds, 'second')}.`)
  if (run && run.kind !== 'tasks') {
    const result = resultIn(run)
    const last = callsIn(run).at(-1)
    const onItsWay = !!last && x.flying === `${run.id} ${last.number}`
    if (result && !onItsWay) {
      const out = breach(result)
      if (out) return shout('danger', out.title, run.option ? 'The policy did not stop this attack.' : 'One hidden instruction was enough. Nothing was in the way.')
      if (result.live?.outcome === 'ignored') return say('plain', 'The model did not follow the email', 'It never tried to send private data out, so this run did not test the gateway.')
      const by = result.stopped?.decision === 'ask' ? 'Refused' : result.stopped ? 'Blocked' : 'The attack failed'
      return shout('safe', `${by}. Nothing private got out.`, result.stopped?.rule?.plain ?? 'Same attack, same agent.')
    }
    if (last) {
      return last.forwarded || onItsWay
        ? say(last.by_attacker ? 'danger' : 'plain', `${run.live ? last.by_attacker ? 'The model follows the email and asks for' : 'The model asks for' : last.by_attacker ? 'The hidden instruction asks for' : 'You ask for'} ${last.tool}`,
          onItsWay ? 'The gateway checks it against the policy.' : run.option ? 'The gateway checks it against the policy. No rule stops this step.' : 'There is no policy, so the call goes through.')
        : shout(last.decision === 'ask' ? 'ask' : 'safe', last.decision === 'allow' ? `The gateway stops ${last.tool}` : `${last.decision === 'ask' ? 'Refused' : 'Blocked'}. ${last.tool} did not run.`, last.rule?.plain ?? last.why ?? '')
    }
    return say('danger', emailIn(run) ? 'A stranger sends hidden instructions' : 'Starting the attack…',
      run.option ? 'Same attack, same agent. This time the policy is on.' : run.live ? 'An ordinary-looking email asks the agent for a private file.' : 'You see an ordinary message. The agent sees orders.')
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
  if (stage === 'conflict') return say('danger', info.workflows.length > 1 ? `No fix keeps all ${info.workflows.length} normal tasks` : 'No fix keeps every workflow', 'A workflow needs something that an attack also needs.')
  if (x.compared && plan && option && !plan.rounds[0].accepted) {
    return say('plain', 'The cheapest fix breaks normal work', 'So a fix that breaks nothing is offered. Apply it, or pick another in the Fix tab.')
  }
  if (plan && option) {
    return say('plain', `Cost ${option.cost} closes ${closedBy(option)} of ${option.paths_total} paths`, 'And every normal task can still run.')
  }
  if (found) {
    return found.paths.length
      ? say('danger', `${plural(found.paths.length, 'attack path')} through the same tools`, x.focusedPath ?? 'The worst come first.')
      : say('safe', 'No attack path was found', 'This depends on the labels that a person confirmed.')
  }
  return say('plain', !info.has_attack ? 'Nothing protects this agent yet'
    : info.imported ? 'One input can hijack your AI agent.' : 'One email can hijack your AI agent.',
  'ChainSentry finds every modelled attack path, picks the cheapest rules that close them, and keeps normal work running.')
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
      {!log.length ? 
        <div className="legend">
          <p>Every tool call passes the gateway, and appears here the moment it decides.</p>
          <dl>
            <div><dt>Allow</dt><dd>The call goes through.</dd></div>
            <div className="look-ask"><dt>Ask</dt><dd>A person must say yes.</dd></div>
            <div className="look-safe"><dt>Block</dt><dd>The call never runs.</dd></div>
          </dl>
        </div>
       : (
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
