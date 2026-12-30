import '@fontsource-variable/archivo/standard.css'
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import './tokens.css'
import './styles.css'
import { type ReactNode, StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentContext, type AgentInfo, type Agents, type ImportResult, useAnswer } from './api'
import { EvidenceView } from './evidence'
import { ControlRoom } from './room'
import { ImportView, SetupView } from './setup'
import { ThemeButton } from './theme'

const NEW = ' new'  // not a possible agent id

type Go = (agent: string | null, setup?: boolean, note?: string | null) => void

function Demo({ note, setup, live, bar, go, imported, evidence }: {
  note: string | null; setup: boolean; live: boolean; bar: (middle: ReactNode, info: AgentInfo | null) => ReactNode; go: Go; imported: (r: ImportResult) => void; evidence: () => void
}) {
  const loaded = useAnswer<AgentInfo>('/api/agent', 'GET')
  const { ask } = loaded
  useEffect(() => void ask(), [ask])
  const [latest, setLatest] = useState<AgentInfo | null>(null)
  const [visit, setVisit] = useState(0)
  const info = latest ?? loaded.data
  const agent = info?.imported ? info.id : null
  if (!info) return <div className="room">{bar(null, null)}<main id="main"><p className="empty" role={loaded.error ? 'alert' : 'status'}>{loaded.error ?? 'Loading the agent…'}</p></main></div>
  const waiting = info.tools.some((t) => t.label_status !== 'confirmed')
  if (info.imported && (setup || waiting || latest)) {
    return <SetupView info={info} note={note} imported={imported} changed={setLatest} bar={(middle) => bar(middle, info)} open={() => go(agent)} />
  }
  return <ControlRoom key={visit} info={info} live={live} bar={(status) => bar(status, info)}
    setup={() => go(agent, true)} reset={() => setVisit((v) => v + 1)} evidence={evidence} />
}

function App() {
  const query = new URLSearchParams(location.search)
  const [visit, setVisit] = useState(0)
  const [agent, setAgent] = useState<string | null>(query.has('import') ? NEW : query.get('agent'))
  const [setup, setSetup] = useState(query.has('setup'))
  const [note, setNote] = useState<string | null>(null)
  const [live, setLive] = useState(false)  // a real model as the agent, only ever by choice
  // The evidence opens over the page, so the story underneath keeps its place.
  const [evidence, setEvidence] = useState(query.has('evidence'))
  const opener = useRef<HTMLElement | null>(null)
  const showEvidence = () => {
    opener.current = document.activeElement as HTMLElement | null
    const where = new URLSearchParams(location.search)
    where.set('evidence', '')
    history.pushState(null, '', `?${where}`)
    setEvidence(true)
  }
  const hideEvidence = () => {
    const where = new URLSearchParams(location.search)
    where.delete('evidence')
    history.replaceState(null, '', where.size ? `?${where}` : location.pathname)
    setEvidence(false)
  }
  useEffect(() => {
    const moved = () => setEvidence(new URLSearchParams(location.search).has('evidence'))
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])
  useEffect(() => {
    if (!evidence) opener.current?.focus()
  }, [evidence])
  const agents = useAnswer<Agents>('/api/agents', 'GET')
  const { ask } = agents
  useEffect(() => void ask(), [ask])

  const go: Go = (next, toSetup = false, message = null) => {
    setAgent(next)
    setSetup(toSetup)
    setNote(message)
    setLive(false)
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
      <h1 translate="no"><a href="/">ChainSentry</a></h1>
      <label className="picker"><span>Agent</span>
        <select name="agent" className={agents.data?.variants.some((v) => v.id === agent) ? 'long' : undefined} value={agent ?? ''} onChange={(e) => go(e.target.value || null)}>
          <option value="">{agents.data?.example ?? 'Loading…'}</option>
          {agents.data?.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          {agents.data?.imported.map((id) => <option key={id} value={id}>{id} (imported)</option>)}
          <option value={NEW}>Import an agent…</option>
        </select>
      </label>
      {middle}
      <div className="bar-end">
        {info?.live_model && <div className="switch" role="group" aria-label="Agent used in the runs">
          {[false, true].map((on) => <button key={`${on}`} aria-pressed={live === on} onClick={() => {
            if (live === on) return
            setLive(on)
            setVisit((v) => v + 1)  // the two are never mixed on one screen
          }}>{on ? 'Live' : 'Scripted'}</button>)}
        </div>}
        {agent !== NEW && <p className="honest"><b>{live && info?.live_model ? <span translate="no">{info.live_model}</span> : 'Scripted agent'}, simulated tools</b>
          <span>{info?.imported ? 'Generated simulation' : 'Worked example'}</span></p>}
        <button className="quiet" onClick={showEvidence}>Evidence</button>
        {info?.imported && !setup && info.nodes.length > 0 && <button className="quiet" onClick={() => go(agent, true)}>Labels</button>}
        {agent === NEW ? <button className="quiet" onClick={() => go(null)}>Cancel</button>
          : !setup && !!info?.nodes.length && <button className="quiet" onClick={() => setVisit((v) => v + 1)}>Reset</button>}
        <ThemeButton />
      </div>
    </header>
  )
  return (
    <>
    <div className="app" key={visit} inert={evidence}>
      {agent === NEW
        ? <ImportView bar={bar(null, null)} labelsBy={agents.data?.labels_by ?? ''} done={imported} />
        : <AgentContext value={agent}><Demo note={note} setup={setup} live={live} bar={bar} go={go} imported={imported} evidence={showEvidence} /></AgentContext>}
    </div>
    {evidence && <EvidenceView close={hideEvidence} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
