/** Everything a person decides about an imported agent: labels, destinations, workflows and costs. */
import { type ReactNode, useState } from 'react'
import {
  type AgentInfo, type Destination, type ImportResult, type Label, type Tool, type TrustedList, useChange,
} from './api'
import { Empty, LABELS, Tag } from './parts'

const LabelChip = ({ label }: { label: Label }) => <span className="chip">{LABELS[label].name}</span>

function Step(props: { title: string; lead: ReactNode; children?: ReactNode }) {
  return (
    <section className="step" aria-labelledby="step-title">
      <header className="step-head"><h2 id="step-title">{props.title}</h2><p>{props.lead}</p></header>
      {props.children}
    </section>
  )
}

const ALL = Object.keys(LABELS) as Label[]
const percent = (n: number) => `${Math.round(n * 100)}%`
type Changed = (info: AgentInfo) => void

export function ImportForm({ url, named, done }: { url: string; named: boolean; done: (r: ImportResult) => void }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [server, setServer] = useState('')
  const { running, error, send } = useChange<ImportResult>()
  const start = (source: { definitions: string } | { url: string }) => void send(url, 'POST', { name, ...source }, done)
  const ready = !running && (!named || name.trim() !== '')
  return (
    <div className="import">
      {named && (
        <label className="field">Name of the agent
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <div className="import-ways">
        <form className="card" onSubmit={(e) => { e.preventDefault(); start({ definitions: text }) }}>
          <h3>From a JSON file</h3>
          <p>MCP tool definitions, as a server’s tools/list returns them.</p>
          <input
            type="file" accept=".json,application/json" aria-label="JSON file"
            onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? '')}
          />
          <textarea aria-label="Tool definitions" rows={8} spellCheck={false} value={text}
            placeholder="…or paste the JSON here" onChange={(e) => setText(e.target.value)} />
          <button disabled={!ready || !text.trim()}>{running ? 'Reading…' : 'Import from JSON'}</button>
        </form>
        <form className="card" onSubmit={(e) => { e.preventDefault(); start({ url: server }) }}>
          <h3>From a running MCP server</h3>
          <p>Only a server on this computer. ChainSentry asks for its list of tools and calls none of them.</p>
          <input aria-label="Server address" value={server} placeholder="http://localhost:8000/mcp"
            onChange={(e) => setServer(e.target.value)} />
          <button disabled={!ready || !server.trim()}>{running ? 'Asking…' : 'Import from server'}</button>
        </form>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export function ImportStep({ labelsBy, done }: { labelsBy: string; done: (r: ImportResult) => void }) {
  return (
    <Step title="Import an agent" lead={labelsBy === 'claude'
      ? 'Claude will suggest labels, so the tool definitions are sent to Anthropic. You then check every one.'
      : 'Simple rules on this computer will suggest labels. You then check every one.'}>
      <ImportForm url="/api/agents" named done={done} />
    </Step>
  )
}

function Review({ tool, agent, changed }: { tool: Tool; agent: string; changed: Changed }) {
  const confirmed = tool.label_status === 'confirmed'
  const [open, setOpen] = useState(!confirmed)
  const [labels, setLabels] = useState<Label[]>(tool.labels)
  const [places, setPlaces] = useState<Destination>(
    (confirmed ? tool.destination : tool.suggested_destination) ?? { args: [], kind: 'email' })
  const { running, error, send } = useChange<AgentInfo>()
  const flip = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

  if (!open) {
    return (
      <article className="card review reviewed">
        <h3 className="tool">{tool.id}</h3>
        <div className="chips">
          {tool.labels.length ? tool.labels.map((l) => <LabelChip key={l} label={l} />) : <span>None of the four labels</span>}
        </div>
        {tool.new && <Tag>New</Tag>}
        <span className="verdict">✓ Confirmed</span>
        <button className="quiet" onClick={() => setOpen(true)}>Change</button>
      </article>
    )
  }
  const sends = labels.includes('sends_out')
  const choosable = tool.hides_address ? [] : tool.args.filter((a) => a.can_be_checked)
  return (
    <article className="card review">
      <header>
        <h3 className="tool">{tool.id}</h3>
        {tool.new && <Tag>New</Tag>}
        <span className="blocked">{confirmed ? 'Changing' : 'Not confirmed, so it is blocked'}</span>
      </header>
      <p>The tool’s author says: <q>{tool.description || 'nothing'}</q></p>
      {tool.warning && <p className="steering" role="alert"><b>Warning.</b> {tool.warning}</p>}
      <div className="judgements">
        {ALL.map((label) => {
          const s = tool.suggestions.find((x) => x.label === label)!
          return (
            <label key={label} className={`judgement${labels.includes(label) ? ' on' : ''}`}>
              <span className="judgement-top">
                <input type="checkbox" checked={labels.includes(label)} onChange={() => setLabels(flip(labels, label))} />
                <b>{LABELS[label].name}</b>
              </span>
              <span>Suggested: {s.suggested ? 'yes' : 'no'}, {percent(s.confidence)} sure</span>
              <span>{s.reason}</span>
            </label>
          )
        })}
      </div>
      {sends && (
        <fieldset className="places">
          <legend>Which arguments say where the data goes?</legend>
          {choosable.map((a) => (
            <label key={a.name}>
              <input type="checkbox" checked={places.args.includes(a.name)}
                onChange={() => setPlaces({ ...places, args: flip(places.args, a.name) })} /> {a.name}
            </label>
          ))}
          {places.args.length > 0 && (
            <label>They hold{' '}
              <select value={places.kind} onChange={(e) => setPlaces({ ...places, kind: e.target.value as Destination['kind'] })}>
                <option value="email">email addresses</option>
                <option value="web_host">web addresses</option>
                <option value="text">other names</option>
              </select>
            </label>
          )}
          {places.args.length === 0 && (
            <p>{tool.hides_address ? 'One argument could hide an address, so none can be checked. ' : 'None ticked. '}
              Every use will count as going to a stranger.</p>
          )}
        </fieldset>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        <span>Suggested by {tool.suggested_by === 'claude' ? 'Claude' : 'simple rules'}. You decide.</span>
        <button disabled={running} onClick={() => void send(`/api/agents/${agent}/labels`, 'PATCH', {
          tool: tool.id, labels, destination: sends && places.args.length ? places : null,
        }, (info) => { setOpen(false); changed(info) })}>
          {running ? 'Saving…' : `Confirm ${labels.length ? `${labels.length} label${labels.length > 1 ? 's' : ''}` : 'no labels'}`}
        </button>
      </footer>
    </article>
  )
}

const KINDS = { email: 'Email addresses', web_host: 'Web site host names', text: 'Destinations' }

function ListEditor({ list, agent, changed }: { list: TrustedList; agent: string; changed: Changed }) {
  const [text, setText] = useState(list.values.join('\n'))
  const { running, error, send } = useChange<AgentInfo>()
  const values = text.split('\n').map((v) => v.trim()).filter(Boolean)
  const saved = values.join('\n') === list.values.join('\n')
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault()
      void send(`/api/agents/${agent}/lists/${list.name}`, 'PUT', { values }, changed)
    }}>
      <label className="field">{KINDS[list.kind]} you trust ({list.name.replaceAll('_', ' ')})
        <textarea rows={3} spellCheck={false} value={text} placeholder="One per line" onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button disabled={running || saved}>{saved ? 'Saved' : 'Save list'}</button>
    </form>
  )
}

function Workflows({ info, changed }: { info: AgentInfo; changed: Changed }) {
  const [name, setName] = useState('')
  const [steps, setSteps] = useState<{ tool: string; anyone: boolean }[]>([])
  const [unattended, setUnattended] = useState(false)
  const { running, error, send } = useChange<AgentInfo>()
  const url = `/api/agents/${info.id}/workflows`
  const usable = info.tools.filter((t) => t.label_status === 'confirmed')
  return (
    <div className="setup-columns">
      <form className="card" onSubmit={(e) => {
        e.preventDefault()
        void send(url, 'POST', { name, steps, unattended }, (next) => {
          setName(''); setSteps([]); setUnattended(false); changed(next)
        })
      }}>
        <h3>Add a workflow</h3>
        <label className="field">What the agent does
          <input value={name} maxLength={120} placeholder="A short name" onChange={(e) => setName(e.target.value)} />
        </label>
        <ol className="flow-steps">
          {steps.map((s, i) => (
            <li key={i}>
              <span className="tool">{s.tool}</span>
              {usable.find((t) => t.id === s.tool)?.destination && (
                <select aria-label={`Who step ${i + 1} reaches`} value={s.anyone ? 'anyone' : 'approved'}
                  onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, anyone: e.target.value === 'anyone' } : x)))}>
                  <option value="approved">approved only</option>
                  <option value="anyone">anyone</option>
                </select>
              )}
              <button type="button" className="quiet" aria-label={`Remove step ${i + 1}`}
                onClick={() => setSteps(steps.filter((_, j) => j !== i))}>✕</button>
            </li>
          ))}
        </ol>
        <select aria-label="Add a step" value="" onChange={(e) => setSteps([...steps, { tool: e.target.value, anyone: false }])}>
          <option value="" disabled>Add a step…</option>
          {usable.map((t) => <option key={t.id}>{t.id}</option>)}
        </select>
        <label className="tick">
          <input type="checkbox" checked={unattended} onChange={(e) => setUnattended(e.target.checked)} />
          Runs with nobody there to approve
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={running || !name.trim() || !steps.length}>Add workflow</button>
      </form>
      {!info.workflows.length ? <Empty>No workflows yet. Without them, a fix may break the agent’s work.</Empty> : (
        <ul className="flows">
          {info.workflows.map((w) => (
            <li key={w.id} className="card">
              <div>
                <h3>{w.name}</h3>
                <p>{w.steps.map((s) => s.tool + (s.reaches ? ` (${s.reaches === 'anyone' ? 'anyone' : 'approved only'})` : '')).join(' → ')}</p>
                {w.unattended && <p><b>Nobody there to approve</b></p>}
              </div>
              <button className="quiet" disabled={running}
                onClick={() => void send(`${url}/${w.id}`, 'DELETE', undefined, changed)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Part({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return <section className="setup-part"><h3>{title}</h3><p>{lead}</p>{children}</section>
}

export function ReviewStep({ info, note, changed, imported }: {
  info: AgentInfo; note: string | null; changed: Changed; imported: (r: ImportResult) => void
}) {
  const waiting = info.tools.filter((t) => t.label_status !== 'confirmed').length
  return (
    <Step title="Check the labels" lead={waiting
      ? `${waiting} of ${info.tools.length} tools still need a person. Until then they are blocked and nothing is analysed.`
      : `A person confirmed the labels on all ${info.tools.length} tools.`}>
      {note && <p className="error" role="status">{note}</p>}
      <div className="reviews">
        {/* The key changes when a tool is imported again, so an old choice is never shown for a new definition. */}
        {info.tools.map((t) => (
          <Review key={`${t.id} ${t.label_status} ${t.description}`} tool={t} agent={info.id} changed={changed} />
        ))}
      </div>
      {info.lists.length > 0 && (
        <Part title="Approved destinations" lead="The gateway trusts exactly these. Never fill them from what a tool returns.">
          <div className="lists">
            {info.lists.map((l) => (
              <ListEditor key={`${l.name} ${l.values.join()}`} list={l} agent={info.id} changed={changed} />
            ))}
          </div>
        </Part>
      )}
      <Part title="Workflows that must keep working" lead="A fix that breaks one of these is rejected.">
        <Workflows info={info} changed={changed} />
      </Part>
      {info.controls.length > 0 && <CostEditor key={info.controls.map((c) => c.cost).join()} info={info} changed={changed} />}
      <details className="setup-part">
        <summary>Add a tool to this agent</summary>
        <ImportForm key={info.tools.length} url={`/api/agents/${info.id}/tools`} named={false} done={imported} />
      </details>
    </Step>
  )
}

export function CostEditor({ info, changed }: { info: AgentInfo; changed: Changed }) {
  const [costs, setCosts] = useState<Record<string, number>>({})
  const { running, error, send } = useChange<AgentInfo>()
  const edited = Object.values(costs).every((c) => Number.isInteger(c) && c >= 0 && c <= 100) && Object.keys(costs).length > 0
  return (
    <details className="setup-part costs">
      <summary>Control costs ({info.controls.length} controls suggested from the labels)</summary>
      <p>Guide: 1 for a silent limit that rarely matters, 3 for an approval prompt, 5 for a blocked task. Saving clears earlier results.</p>
      <form onSubmit={(e) => {
        e.preventDefault()
        void send(`/api/agents/${info.id}/costs`, 'PATCH', { costs }, changed)
      }}>
        <ul>
          {info.controls.map((c) => (
            <li key={c.id}>
              <Tag>{c.id}</Tag>
              <span>{c.plain}</span>
              <span className="basis">{c.cost_basis === 'hand-set' ? 'Set by you' : 'Default'}</span>
              <input type="number" min={0} max={100} aria-label={`Cost of ${c.id}`}
                value={Number.isNaN(costs[c.id]) ? '' : costs[c.id] ?? c.cost}
                onChange={(e) => setCosts({ ...costs, [c.id]: e.target.valueAsNumber })} />
            </li>
          ))}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={running || !edited}>Save costs</button>
      </form>
    </details>
  )
}
