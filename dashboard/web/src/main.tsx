import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import '@xyflow/react/dist/base.css'
import './styles.css'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentContext, type AgentInfo, type Agents, type ImportResult, type Plan, useAnswer } from './api'
import { Empty, Step } from './parts'
import { ImportStep, ReviewStep } from './setup'
import { AgentStep, AttackStep, FixStep, GraphStep, ProveStep, ScoreStep } from './steps'

const STEPS = [
  ['agent', 'Agent'], ['attack', 'Attack'], ['graph', 'Graph'], ['fix', 'Fix'], ['prove', 'Prove'], ['scorecard', 'Scorecard'],
]

/** The step under the middle of the window. */
function useCurrentStep(): string {
  const [current, setCurrent] = useState(STEPS[0][0])
  useEffect(() => {
    // Looked up each time, because Reset and a new fix replace the sections.
    const update = () => {
      const above = STEPS.filter(([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < innerHeight / 2)
      setCurrent((above.at(-1) ?? STEPS[0])[0])
    }
    addEventListener('scroll', update, { passive: true })
    addEventListener('resize', update)
    return () => {
      removeEventListener('scroll', update)
      removeEventListener('resize', update)
    }
  }, [])
  return current
}

const NEW = ' new'  // not a possible agent id

function Header(props: { reset: () => void; agents: Agents | null; current: string | null; choose: (agent: string | null) => void }) {
  const { reset, agents, current: agent, choose } = props
  const current = useCurrentStep()
  return (
    <header className="bar">
      <h1>ChainSentry</h1>
      <select className="agent-picker" aria-label="Agent" value={agent ?? ''} onChange={(e) => choose(e.target.value || null)}>
        <option value="">{agents?.example ?? 'Loading…'}</option>
        {agents?.imported.map((id) => <option key={id} value={id}>{id} (imported)</option>)}
        <option value={NEW}>+ Import an agent…</option>
      </select>
      <nav aria-label="Steps">
        {STEPS.map(([id, name], i) => (
          <a key={id} href={`#${id}`} aria-current={id === current ? 'step' : undefined}>{i + 1} {name}</a>
        ))}
      </nav>
      <button className="quiet" onClick={reset}>Reset</button>
    </header>
  )
}

/** Steps 2 to 6. Shown afresh whenever a label, list, workflow or cost changes, so no old answer stays. */
function Analysis({ info, changed }: { info: AgentInfo; changed: (info: AgentInfo) => void }) {
  const fix = useAnswer<Plan>('/api/optimise')
  const [chosen, setChosen] = useState<string | null>(null)
  const option = fix.data?.options.find((o) => o.id === chosen) ?? fix.data?.options[0]
  return (
    <>
      <AttackStep info={info} />
      <GraphStep />
      <FixStep info={info} changed={changed} plan={fix.data} running={fix.running} error={fix.error} ask={fix.ask}
        option={option} choose={setChosen} />
      {/* A different fix needs its own proof, so results from the last one are cleared. */}
      <ProveStep key={`prove ${option?.id}`} option={option} />
      <ScoreStep key={`score ${option?.id}`} info={info} option={option} />
    </>
  )
}

function Demo({ note, imported }: { note: string | null; imported: (r: ImportResult) => void }) {
  const loaded = useAnswer<AgentInfo>('/api/agent', 'GET')
  const { ask } = loaded
  useEffect(() => void ask(), [ask])
  const [latest, setLatest] = useState<AgentInfo | null>(null)
  const [version, setVersion] = useState(0)
  const info = latest ?? loaded.data
  const changed = (next: AgentInfo) => {
    setLatest(next)
    setVersion((v) => v + 1)
  }
  if (!info) return <Step number={1} id="agent" title="The agent" lead="Loading the agent…" error={loaded.error} />
  const waiting = info.tools.filter((t) => t.label_status !== 'confirmed').length
  return (
    <>
      {info.imported
        ? <ReviewStep info={info} note={note} changed={changed} imported={imported} />
        : <AgentStep info={info} />}
      {waiting
        ? <section className="step locked"><Empty>Steps 2 to 6 open when a person has confirmed every tool. {waiting} to go.</Empty></section>
        : <Analysis key={version} info={info} changed={changed} />}
    </>
  )
}

function App() {
  const [visit, setVisit] = useState(0)
  const [agent, setAgent] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const agents = useAnswer<Agents>('/api/agents', 'GET')
  const { ask } = agents
  useEffect(() => void ask(), [ask])
  const show = (next: string | null, message: string | null = null) => {
    setAgent(next)
    setNote(message)
    setVisit((v) => v + 1)
    history.replaceState(null, '', location.pathname)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const imported = (r: ImportResult) => {
    void ask()
    show(r.id, r.note)
  }
  return (
    <>
      <Header reset={() => show(agent)} agents={agents.data} current={agent} choose={show} />
      <main key={visit}>
        {agent === NEW
          ? <ImportStep labelsBy={agents.data?.labels_by ?? ''} done={imported} />
          : <AgentContext value={agent}><Demo note={note} imported={imported} /></AgentContext>}
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
