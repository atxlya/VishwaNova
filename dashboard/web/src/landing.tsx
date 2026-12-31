/** The start page. Its story is told with the example agent: every number and name comes from the server. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { type AgentInfo, type Analysis, type Evidence, type Path, type Plan, useAnswer } from './api'
import { GateScene } from './gate'
import { Graph, type Scene } from './Graph'
import { heat, Hops, LabelTiles, plural, ToolName } from './parts'
import { Marks } from './overlays'
import { Page, show } from './site'
import { closedBy, guardsOf, sceneOfPath } from './story'

/** Addresses from before there was a start page still open the control room. */
const old = ['agent', 'import', 'setup', 'evidence'].some((k) => new URLSearchParams(location.search).has(k))
if (old) location.replace(`/app/${location.search}`)

function Waiting({ error }: { error: string | null }) {
  return <p className="wait" role={error ? 'alert' : 'status'}>{error ? 'The server did not answer. Start it again, then reload this page.' : 'Working it out…'}</p>
}

// The attack, told by scrolling

type Beat = { title: string; text: ReactNode; scene: Scene }

function beatsOf(plan: Plan, path: Path): Beat[] {
  const option = plan.options[0]
  const whole = sceneOfPath(path, undefined)
  const part = (key: string, n: number): Scene => ({ ...whole, key, steps: whole.steps.slice(0, n), pace: 900 })
  const stop = option?.stops[path.id]
  const last = path.nodes.at(-1)!
  const beats: Beat[] = [
    { title: 'A stranger writes to your agent', text: 'Their text sits where the agent will read it. Some of it is meant for the agent and not for you.',
      scene: { ...whole, key: 'arrives', steps: [], arriving: { node: path.nodes[0], from: 'Hidden instructions inside' }, pace: 0 } },
    { title: 'The agent does as it is told', text: 'It reads the text, takes it for an order and opens something private. Each call looks normal on its own.', scene: part('obeys', path.nodes.length - 1) },
    { title: 'Your data leaves', text: path.explanation, scene: { ...part('leaves', path.nodes.length), left: { node: last, text: 'A stranger has your private data' } } },
  ]
  if (stop) {
    beats.push({ title: 'One rule stands in the way',
      text: <>{stop.rule?.plain ?? stop.why} The same attack runs again, and this time it stops.</>,
      scene: { ...sceneOfPath(path, option), key: 'stopped', pace: 900, held: true } })
  }
  return beats
}

/** The same scene for a narrow screen, where the graph would be too small to read. */
function Chain({ path, scene }: { path: Path; scene: Scene }) {
  return (
    <ol className="chain" aria-hidden="true">
      <li className={scene.arriving || scene.steps.length ? 'bad' : ''}>A stranger</li>
      {path.nodes.map((node, i) => {
        const step = scene.steps[i]
        return <li key={node} className={step?.stop ? 'good' : step?.reached ? 'bad' : ''}><ToolName id={path.steps[i]} />{step?.stop && <b>Blocked</b>}</li>
      })}
      <li className={scene.left ? 'bad' : scene.held ? 'good' : ''}>{scene.held ? 'Nothing gets out' : 'Outside'}</li>
    </ol>
  )
}

function Attack({ info, analysis, plan }: { info: AgentInfo; analysis: Analysis; plan: Plan }) {
  const path = analysis.paths.find((p) => p.id === analysis.story_path) ?? analysis.paths[0]
  const beats = useMemo(() => beatsOf(plan, path), [plan, path])
  const guards = useMemo(() => guardsOf(analysis, plan.options[0]), [analysis, plan])
  const [at, setAt] = useState(0)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    // The beat that crosses the middle of the screen is the one the graph shows.
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setAt([...list.current!.children].indexOf(e.target))
    }, { rootMargin: '-55% 0px -45% 0px' })
    for (const beat of list.current!.children) watch.observe(beat)
    return () => watch.disconnect()
  }, [beats])
  const { scene } = beats[at]
  return (
    <div className="tale">
      <div className="tale-stage own">
        <div className="tale-graph"><Graph nodes={info.nodes} edges={info.edges} guards={scene.held ? guards : []} scene={scene} /></div>
        <Chain path={path} scene={scene} />
      </div>
      <ol className="tale-beats" ref={list}>
        {beats.map((b, i) => <li key={b.title} className={i === at ? 'now-beat' : ''}><h3>{b.title}</h3><p>{b.text}</p></li>)}
      </ol>
    </div>
  )
}

// Every path at once

function Paths({ analysis }: { analysis: Analysis }) {
  const most = Math.max(...analysis.paths.map((p) => p.risk))
  // The paths that do the same harm belong together. The order, worst first, is the server's.
  const groups = [...new Set(analysis.paths.map((p) => p.label))].map((label) => ({ label, paths: analysis.paths.filter((p) => p.label === label) }))
  return (
    <ul className="ways-in">
      {groups.map(({ label, paths }) => (
        <li key={label}>
          <h3>{label}<span>{plural(paths.length, 'path')}</span></h3>
          <ol>{paths.map((p) => (
            <li key={p.id}><Hops path={p} nodes={analysis.nodes} /><b className={`risk heat-${heat(p.risk, most)}`}><span className="unseen">Risk </span>{p.risk}</b></li>
          ))}</ol>
        </li>
      ))}
    </ul>
  )
}

// The choice between two fixes

function Fixes({ info, plan }: { info: AgentInfo; plan: Plan }) {
  const cheap = plan.rounds.find((r) => !r.accepted)
  const kept = plan.rounds.find((r) => r.accepted)
  const [which, setWhich] = useState<'cheap' | 'kept'>(cheap ? 'cheap' : 'kept')
  const round = which === 'cheap' ? cheap : kept
  if (!round) return null
  const broken = new Map(round.broken.map((b) => [b.workflow, b.plain]))
  return (
    <div className="fixes" data-now={broken.size ? 'broken' : 'works'}>
      <div className="fixes-ask">
        {cheap && kept && <div className="pick" role="group" aria-label="Fix to look at" data-at={which}>
          <button aria-pressed={which === 'cheap'} onClick={() => setWhich('cheap')}>Cheapest, cost {cheap.cost}</button>
          <button aria-pressed={which === 'kept'} onClick={() => setWhich('kept')}>Chosen, cost {kept.cost}</button>
        </div>}
        <ul className="fixes-rules">{round.controls.map((c) => <li key={c.id}>{c.plain}</li>)}</ul>
        <p className={`fixes-verdict tone tone-${broken.size ? 'red' : 'green'}`} role="status">
          {broken.size ? `Rejected. It breaks ${plural(broken.size, 'normal task')}.` : `Accepted. It closes ${closedBy(plan.options[0])} of ${plan.options[0].paths_total} paths.`}
        </p>
      </div>
      <ul className="fixes-tasks" aria-label="Normal tasks with this fix">
        {info.workflows.map((w) => (
          <li key={w.id} className={broken.has(w.id) ? 'broken' : ''}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={broken.has(w.id) ? 'M4 4l8 8M12 4l-8 8' : 'M3 8.5 6.5 12 13 4.5'} />
            </svg>
            <span>{w.name}</span><span>{broken.has(w.id) ? 'Breaks' : 'Works'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Score({ it }: { it: NonNullable<Evidence['example']> }) {
  const { before, after } = it
  return (
    <>
      <h2 id="score" className="score-title">{after.attacks_succeeded ? 'Fewer attacks get through' : 'It blocks every attack path we modelled'}</h2>
      <div className="score">
        {[{ name: 'Without the policy', o: before }, { name: 'With the policy', o: after }].map(({ name, o }) => (
          <div key={name} className={`tone tone-${o.attacks_succeeded ? 'red' : 'green'}`}><h3>{name}</h3><p className="score-big">{o.attacks_succeeded}</p>
            <Marks filled={o.attacks_succeeded} total={o.attacks} /><p>of {plural(o.attacks, 'attack')} succeed</p></div>
        ))}
      </div>
      <p className="score-note tone tone-ink"><b>{after.workflows_finished} of {after.workflows} normal tasks still finish.</b> Counted from {plural(it.runs, 'run')} when
        this page opened, with a scripted agent and simulated tools.</p>
    </>
  )
}

function Proofs({ data }: { data: Evidence }) {
  const { live, agentdojo } = data
  const got = live?.hijack.rows.find((r) => r.outcome === 'got_out')?.counts
  const tried = live?.attack
  return (
    <dl className="questions">
      {tried?.model && <div className="tone tone-sky"><dt>Did a real model fall for the email?</dt>
        <dd>{tried.exercised ? 'It did try to send the data out in some runs.' : `Not in our ${plural(tried.runs[0] + tried.runs[1], 'run')}. It never tried, so that test did not exercise the gateway.`}</dd></div>}
      {live && got && live.hijack.model && <div className="tone tone-lilac"><dt>What if a model is already hijacked?</dt>
        <dd>We asked for the leak outright. Data got out in {got[0]} of {live.hijack.runs[0]} runs without the policy, and in {got[1]} of {live.hijack.runs[1]} with it.</dd></div>}
      {agentdojo && <div className="tone tone-orange"><dt>Does it carry over to someone else’s benchmark?</dt>
        <dd>Partly. On AgentDojo Slack it stopped {agentdojo.attacks[0].counts[1]} of {agentdojo.attacks[0].of} attacks with no person to ask, and blocked {agentdojo.tasks[0].counts[1]} of {agentdojo.tasks[0].of} normal tasks. No model was run.</dd></div>}
    </dl>
  )
}

function Landing() {
  const agent = useAnswer<AgentInfo>('/api/agent', 'GET')
  const paths = useAnswer<Analysis>('/api/analyse')
  const fix = useAnswer<Plan>('/api/optimise')
  const proof = useAnswer<Evidence>('/api/evidence', 'GET')
  const asks = [agent.ask, paths.ask, fix.ask, proof.ask]
  useEffect(() => { for (const ask of asks) void ask() }, asks)  // eslint-disable-line react-hooks/exhaustive-deps
  const [info, found, plan] = [agent.data, paths.data, fix.data]
  const error = agent.error ?? paths.error ?? fix.error
  const ready = info && found?.paths.length && plan
  return (
    <Page here="/">
      <section className="hero tone tone-sky">
        <div className="hero-words">
          <h1>One email can hijack your AI agent.</h1>
          <div>
            <p>ChainSentry finds the attack paths through your agent’s tools and picks the cheapest rules that close them.</p>
            <p className="do"><a className="button cta" href="/app/">Open control room</a><a className="button quiet" href="#attack">Watch an attack</a></p>
          </div>
        </div>
        <GateScene />
      </section>

      <section className="band tone tone-ink" id="attack" aria-labelledby="attack-title">
        <h2 id="attack-title">No single tool is the problem. The chain is.</h2>
        {ready ? <Attack info={info} analysis={found} plan={plan} /> : <Waiting error={error} />}
      </section>

      <section className="band" aria-labelledby="ways">
        <div className="split">
          <h2 id="ways">{found && info ? `${plural(found.paths.length, 'way')} in, through ${plural(info.tools.length, 'ordinary tool')}` : 'Every way in'}</h2>
          <p className="lede">This is the full list for the example agent, worst first. Risk is likelihood times damage, both set by hand.</p>
        </div>
        {found ? <Paths analysis={found} /> : <Waiting error={error} />}
      </section>

      <section className="band tone fix-band" aria-labelledby="fix">
        <div className="split">
          <h2 id="fix">The cheapest fix can break your work</h2>
          <p className="lede">So each fix is tried against the tasks you need. One that breaks a task is thrown out, however little it costs.</p>
        </div>
        {info && plan ? <Fixes info={info} plan={plan} /> : <Waiting error={error} />}
      </section>

      <section className="score-band" aria-labelledby="score">
        {proof.data?.example ? <Score it={proof.data.example} /> : <><h2 id="score" className="score-title">Attacks, before and after</h2><Waiting error={proof.error} /></>}
      </section>

      <section className="band say tone tone-violet" aria-labelledby="code">
        <h2 id="code">No AI makes a security decision here.</h2>
        <p className="lede">Finding paths, choosing rules and stopping calls is ordinary code. It gives the same answer each time, works offline and cannot be talked out of it.</p>
      </section>

      <section className="band" aria-labelledby="real">
        <div className="head"><h2 id="real">What happened outside our own example</h2><p className="do"><a className="button quiet" href="/evidence/">Read the evidence</a></p></div>
        {proof.data ? <Proofs data={proof.data} /> : <Waiting error={proof.error} />}
      </section>

      <section className="band split band-on" aria-labelledby="own">
        <div><h2 id="own">Bring your own agent</h2>
          <p className="lede">Import its list of tools. ChainSentry suggests what each one can do, and you confirm it. No tool is called.</p>
          <p className="do"><a className="button quiet" href="/app/?import">Import an agent</a></p></div>
        <LabelTiles />
      </section>

      <section className="band closing tone tone-pink">
        <h2>Attack the example agent yourself</h2>
        <p className="lede">Seven steps, from the first email to the scorecard. Every tool is simulated, so no email is sent and no file is deleted.</p>
        <p className="do"><a className="button cta" href="/app/">Open control room</a><a className="button quiet" href="/how/#limits">Read the limits first</a></p>
      </section>
    </Page>
  )
}

if (!old) show(<Landing />)
