import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import './styles.css'
import { type ReactNode, StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentContext, type AgentInfo, type Agents, type ImportResult, useAnswer } from './api'
import { ControlRoom } from './room'
import { ImportStep, ReviewStep } from './setup'

const NEW = ' new'  // not a possible agent id

type Go = (agent: string | null, setup?: boolean, note?: string | null) => void

function Demo({ note, setup, bar, go, imported }: {
  note: string | null; setup: boolean; bar: (middle: ReactNode, info: AgentInfo | null) => ReactNode; go: Go; imported: (r: ImportResult) => void
}) {
  const loaded = useAnswer<AgentInfo>('/api/agent', 'GET')
  const { ask } = loaded
  useEffect(() => void ask(), [ask])
  const [latest, setLatest] = useState<AgentInfo | null>(null)
  const [version, setVersion] = useState(0)
  const [visit, setVisit] = useState(0)
  const info = latest ?? loaded.data
  const agent = info?.imported ? info.id : null
  if (!info) return <div className="sheet">{bar(null, null)}<main id="main"><p role="status">{loaded.error ?? 'Loading the agent…'}</p></main></div>
  const waiting = info.tools.some((t) => t.label_status !== 'confirmed')
  if (info.imported && (setup || waiting)) {
    return (
      <div className="sheet">
        {bar(waiting ? null : <button className="main" onClick={() => go(agent)}>Open control room</button>, info)}
        <main id="main">
          <ReviewStep info={info} note={note} imported={imported} changed={(next) => { setLatest(next); setVersion((v) => v + 1) }} />
        </main>
      </div>
    )
  }
  // Shown afresh after any change to the agent, so no old answer stays.
  return <ControlRoom key={`${version} ${visit}`} info={info} bar={(status) => bar(status, info)}
    setup={() => go(agent, true)} reset={() => setVisit((v) => v + 1)} />
}

function App() {
  const query = new URLSearchParams(location.search)
  const [visit, setVisit] = useState(0)
  const [agent, setAgent] = useState<string | null>(query.has('import') ? NEW : query.get('agent'))
  const [setup, setSetup] = useState(query.has('setup'))
  const [note, setNote] = useState<string | null>(null)
  const agents = useAnswer<Agents>('/api/agents', 'GET')
  const { ask } = agents
  useEffect(() => void ask(), [ask])

  const go: Go = (next, toSetup = false, message = null) => {
    setAgent(next)
    setSetup(toSetup)
    setNote(message)
    setVisit((v) => v + 1)
    const where = new URLSearchParams(next === NEW ? { import: '' } : { ...(next && { agent: next }), ...(toSetup && { setup: '' }) })
    history.replaceState(null, '', where.size ? `?${where}` : location.pathname)
  }
  const imported = (r: ImportResult) => {
    void ask()
    go(r.id, true, r.note)
  }

  const bar = (middle: ReactNode, info: AgentInfo | null) => (
    <header className="bar">
      <a className="skip" href="#main">Skip to content</a>
      <h1 translate="no">ChainSentry</h1>
      <label className="picker"><span>Agent</span>
        <select name="agent" value={agent ?? ''} onChange={(e) => go(e.target.value || null)}>
          <option value="">{agents.data?.example ?? 'Loading…'}</option>
          {agents.data?.imported.map((id) => <option key={id} value={id}>{id} (imported)</option>)}
          <option value={NEW}>Import an agent…</option>
        </select>
      </label>
      {middle}
      <div className="bar-end">
        {agent !== NEW && <p className="honest"><span>Scripted agent, simulated tools</span>
          <span>{info?.imported ? 'Generated simulation' : 'Worked example'}</span></p>}
        {info?.imported && !setup && <button className="quiet" onClick={() => go(agent, true)}>Labels</button>}
        <button className="quiet" onClick={() => go(agent === NEW ? null : agent, false)}>{agent === NEW ? 'Cancel' : 'Reset'}</button>
      </div>
    </header>
  )
  return (
    <div className="app" key={visit}>
      {agent === NEW
        ? <div className="sheet">{bar(null, null)}<main id="main"><ImportStep labelsBy={agents.data?.labels_by ?? ''} done={imported} /></main></div>
        : <AgentContext value={agent}><Demo note={note} setup={setup} bar={bar} go={go} imported={imported} /></AgentContext>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
