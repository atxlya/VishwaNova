/** Everything a person decides about an imported agent: labels, destinations, workflows and costs. */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import {
  type AgentInfo, type Destination, type ImportResult, type Label, type Tool, type TrustedList, useChange,
} from './api'
import { Empty, LabelIcon, LABELS, plural, Tag, ToolName } from './parts'

const ALL = Object.keys(LABELS) as Label[]
const percent = new Intl.NumberFormat(undefined, { style: 'percent' })
type Changed = (info: AgentInfo) => void

// Import

export function ImportForm({ url, named, done }: { url: string; named: boolean; done: (r: ImportResult) => void }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [server, setServer] = useState('')
  const [from, setFrom] = useState<'file' | 'server'>('file')
  const { running, error, send } = useChange<ImportResult>()
  const source = from === 'file' ? 'definitions' : 'server'
  const missing = named && !name.trim() ? { field: 'agent-name', text: 'Give the agent a name.' }
    : from === 'file' ? !text.trim() && { field: 'definitions', text: 'Choose a file or paste the tool definitions.' }
      : !server.trim() && { field: 'server', text: 'Enter the server address.' }
  const [asked, setAsked] = useState(false)
  const start = (e: FormEvent) => {
    e.preventDefault()
    setAsked(true)
    if (missing) {
      return (e.currentTarget as HTMLFormElement).querySelector<HTMLElement>(`[name=${missing.field}]`)?.focus()
    }
    if (!running) void send(url, 'POST', { name, ...(from === 'file' ? { definitions: text } : { url: server }) }, done)
  }
  // A mistake is explained beside the field it is about.
  const wrong = (field: string) => asked && missing && missing.field === field
  const say = (field: string) => wrong(field) && <p className="field-error" role="alert" id={`${field}-error`}>{(missing as { text: string }).text}</p>
  const mark = (field: string) => (wrong(field) ? { 'aria-invalid': true, 'aria-describedby': `${field}-error` } : {})
  return (
    <form className="import" onSubmit={start} noValidate>
      <div className="import-ask">
        {named && (
          <div className="field"><label htmlFor="agent-name">Name of the agent</label>
            <input id="agent-name" name="agent-name" autoComplete="off" value={name} maxLength={80} placeholder="Support assistant…" {...mark('agent-name')} onChange={(e) => setName(e.target.value)} />
            {say('agent-name')}
          </div>
        )}
        <fieldset className="ways">
          <legend>Where are its tools listed?</legend>
          <label><input type="radio" name="from" checked={from === 'file'} onChange={() => setFrom('file')} />
            <span><b>In a JSON file</b><span>MCP tool definitions, as a server’s tools/list returns them.</span></span></label>
          <label><input type="radio" name="from" checked={from === 'server'} onChange={() => setFrom('server')} />
            <span><b>On a running MCP server</b><span>Only on this computer. ChainSentry asks for the list and calls no tool.</span></span></label>
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="main">{running ? 'Reading the tools…' : 'Import tools'}</button>
      </div>
      {from === 'file' ? (
        <div className="field import-from">
          <label htmlFor="definitions">Tool definitions</label>
          <input type="file" name="definitions-file" accept=".json,application/json" aria-label="JSON file"
            onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? '')} />
          <textarea id="definitions" name="definitions" spellCheck={false} autoComplete="off" value={text}
            placeholder="Or paste the JSON here…" {...mark(source)} onChange={(e) => setText(e.target.value)} />
          {say(source)}
        </div>
      ) : (
        <div className="field import-from">
          <label htmlFor="server">Server address</label>
          <input id="server" name="server" type="url" autoComplete="off" spellCheck={false} value={server} placeholder="http://localhost:8000/mcp…"
            {...mark(source)} onChange={(e) => setServer(e.target.value)} />
          {say(source)}
        </div>
      )}
    </form>
  )
}

export function ImportView({ bar, labelsBy, done }: { bar: ReactNode; labelsBy: string; done: (r: ImportResult) => void }) {
  return (
    <div className="room room-setup">
      {bar}
      <main className="deck deck-setup" id="main">
        <div className="left">
          <section className="panel" aria-labelledby="next-title">
            <header><h2 id="next-title">What happens next</h2></header>
            <ol className="plan">
              <li><b>You import the tools</b>Names and descriptions are read as untrusted text.</li>
              <li><b>Labels are suggested</b>{labelsBy === 'claude'
                ? 'Claude suggests them, so the definitions are sent to Anthropic.' : 'Simple rules on this computer suggest them. Nothing is sent.'}</li>
              <li><b>You check every tool</b>Until you do, the gateway blocks it.</li>
              <li><b>The control room opens</b>Then you can attack the agent and fix it.</li>
            </ol>
          </section>
        </div>
        <section className="stage" aria-labelledby="setup-title">
          <header className="now"><div className="now-words"><h2 id="setup-title">Import an agent</h2>
            <p>ChainSentry needs the list of its tools, and nothing else.</p></div></header>
          <div className="work"><ImportForm url="/api/agents" named done={done} /></div>
        </section>
      </main>
    </div>
  )
}

// Label review

type Draft = { labels: Label[]; places: Destination; answered: Label[] }
const draftOf = (tool: Tool): Draft => ({
  answered: [],
  labels: tool.labels,
  places: (tool.label_status === 'confirmed' ? tool.destination : tool.suggested_destination) ?? { args: [], kind: 'email' },
})
/** The labels nothing was found about. The person must say yes or no before the tool can be confirmed. */
const questions = (t: Tool) => (t.label_status === 'confirmed' ? [] : t.suggestions.filter((s) => s.unsure).map((s) => s.label))
/** Changes when a tool is imported again, so an old choice is never shown for a new definition. */
const versionOf = (t: Tool) => `${t.id} ${t.label_status} ${t.description}`
const flip = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

type Section = 'lists' | 'tasks' | 'costs' | 'add'
type Place = { tool: string } | { section: Section }

export function SetupView(props: {
  bar: (middle: ReactNode) => ReactNode; info: AgentInfo; note: string | null; changed: Changed
  imported: (r: ImportResult) => void; open: () => void
}) {
  const { bar, info, note, changed, imported, open } = props
  const waiting = info.tools.filter((t) => t.label_status !== 'confirmed')
  const [place, setPlace] = useState<Place>(waiting.length ? { tool: waiting[0].id } : { section: 'tasks' })
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const { running, error, send } = useChange<AgentInfo>()
  const [failed, setFailed] = useState<string | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const go = (next: Place) => {
    setPlace(next)
    setFailed(null)
  }
  const at = JSON.stringify(place)
  useEffect(() => title.current?.focus({ preventScroll: true }), [at])
  // Ticks that were never confirmed would be lost with the page.
  const unsaved = info.tools.some((t) => t.label_status !== 'confirmed' && drafts[versionOf(t)])
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [unsaved])

  const tool = 'tool' in place ? info.tools.find((t) => t.id === place.tool) : undefined
  const draft = tool && (drafts[versionOf(tool)] ?? draftOf(tool))
  const unanswered = tool && draft ? questions(tool).filter((l) => !draft.answered.includes(l)).length : 0
  const confirm = () => {
    if (!tool || !draft || running) return
    if (unanswered) return document.querySelector<HTMLElement>('.question:not(:has(:checked)) input')?.focus()
    setFailed(tool.id)
    void send(`/api/agents/${info.id}/labels`, 'PATCH', {
      tool: tool.id, labels: draft.labels,
      destination: draft.labels.includes('sends_out') && draft.places.args.length ? draft.places : null,
    }, (next) => {
      changed(next)
      const left = next.tools.filter((t) => t.label_status !== 'confirmed')
      const after = left.find((t) => next.tools.indexOf(t) > next.tools.findIndex((x) => x.id === tool.id)) ?? left[0]
      go(after ? { tool: after.id } : { section: next.lists.length ? 'lists' : 'tasks' })
    })
  }
  const same = tool && draft && tool.label_status === 'confirmed' && JSON.stringify(draft) === JSON.stringify(draftOf(tool))
  const main = tool && draft && !same
    ? { name: running ? 'Saving…' : unanswered ? `Answer ${plural(unanswered, 'question')}` : `Confirm ${draft.labels.length ? plural(draft.labels.length, 'label') : 'no labels'}`, act: confirm }
    : waiting.length ? { name: 'Next tool', act: () => go({ tool: waiting[0].id }) } : { name: 'Open control room', act: open }

  const sections: { id: Section; name: string; state: string; title: string; lead: string }[] = [
    { id: 'lists', name: 'Approved destinations', state: plural(info.lists.reduce((n, l) => n + l.values.length, 0), 'entry', 'entries'),
      title: 'Approved destinations', lead: 'The gateway trusts exactly these. Never fill them from what a tool returns.' },
    { id: 'tasks', name: 'Normal tasks', state: `${info.workflows.length}`,
      title: 'Tasks that must keep working', lead: 'A fix that breaks one of these is rejected.' },
    { id: 'costs', name: 'Control costs', state: `${info.controls.length}`,
      title: 'What each control costs you', lead: 'The cheapest set that closes every path wins. Use 1 for a limit that rarely matters, 3 for an approval, 5 for a blocked task.' },
    { id: 'add', name: 'Add a tool', state: '', title: 'Add a tool to this agent', lead: 'You check its labels before anything is analysed again.' },
  ]
  const section = 'section' in place ? sections.find((s) => s.id === place.section) : undefined
  const done = info.tools.length - waiting.length

  return (
    <div className="room room-setup">
      {bar(<div className="status" role="status">
        <span className="stat"><span>Tools checked</span><b>{done} of {info.tools.length}</b></span>
        <span className="stat"><span>{waiting.length ? 'The gateway blocks the rest, and nothing is analysed yet.' : 'Every tool was confirmed by a person.'}</span></span>
      </div>)}
      <main className="deck deck-setup" id="main">
        <nav className="left" aria-label="Setup">
          <section className="panel setup-tools" aria-labelledby="setup-tools">
            <header><h2 id="setup-tools">Tools</h2><span>{waiting.length ? `${waiting.length} to check` : 'All checked'}</span></header>
            <ul>
              {info.tools.map((t) => (
                <li key={t.id}>
                  <button className="row" aria-current={tool?.id === t.id} onClick={() => go({ tool: t.id })}>
                    <span className="row-top"><ToolName id={t.id} />{t.new && <Tag>New</Tag>}
                      <span className="row-state">{t.label_status === 'confirmed' ? 'Checked' : 'To check'}</span></span>
                    {t.label_status === 'confirmed' && <span className="hops">{t.labels.length ? t.labels.map((l) => <span key={l} className={`hop kind kind-${l}`}>{LABELS[l].name}</span>) : 'No risk label'}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel setup-rest" aria-labelledby="setup-rest">
            <header><h2 id="setup-rest">Agent</h2></header>
            <ul>
              {sections.map((s) => (
                <li key={s.id}><button className="row" aria-current={section?.id === s.id} onClick={() => go({ section: s.id })}>
                  <span className="row-top"><span>{s.name}</span><span className="row-state">{s.state}</span></span></button></li>
              ))}
            </ul>
          </section>
        </nav>
        <section className="stage" aria-labelledby="setup-title">
          <header className="now">
            <div className="now-words">
              <h2 id="setup-title" ref={title} tabIndex={-1}>{tool ? <ToolName id={tool.id} /> : section?.title}</h2>
              <p>{tool ? <>Its author says: “{tool.description || 'nothing'}”</> : section?.lead}</p>
            </div>
            <div className="now-do"><button className="main" aria-disabled={running} onClick={main.act}>{main.name}</button></div>
          </header>
          <div className="work" key={at}>
            {note && <p className="error" role="status">{note}</p>}
            {error && failed === tool?.id && <p className="error" role="alert">{error}</p>}
            {tool && draft && <Review tool={tool} draft={draft} change={(d) => setDrafts({ ...drafts, [versionOf(tool)]: d })} />}
            {section?.id === 'lists' && (info.lists.length ? (
              <div className="lists">{info.lists.map((l) => (
                <ListEditor key={`${l.name} ${l.values.join()}`} list={l} agent={info.id} changed={changed} />))}</div>
            ) : <Empty>No checked tool has a destination that can be compared with a list.</Empty>)}
            {section?.id === 'tasks' && <Workflows info={info} changed={changed} />}
            {section?.id === 'costs' && (info.controls.length
              ? <CostEditor key={info.controls.map((c) => c.cost).join()} info={info} changed={changed} />
              : <Empty>Controls are suggested from the labels you confirm.</Empty>)}
            {section?.id === 'add' && <ImportForm key={info.tools.length} url={`/api/agents/${info.id}/tools`} named={false} done={imported} />}
          </div>
        </section>
      </main>
    </div>
  )
}

function Review({ tool, draft, change }: { tool: Tool; draft: Draft; change: (d: Draft) => void }) {
  const { labels, places } = draft
  const choosable = tool.hides_address ? [] : tool.args.filter((a) => a.can_be_checked)
  return (
    <div className="review">
      <div className="review-ask">
      {tool.warning && <p className="steering" role="alert"><b>This description tries to steer you.</b> {tool.warning}</p>}
      <fieldset className="judgements">
        <legend>What can this tool do? Tick all that apply.</legend>
        {ALL.map((label) => {
          const s = tool.suggestions.find((x) => x.label === label)!
          if (questions(tool).includes(label)) {
            const answer = (yes: boolean) => change({
              ...draft, answered: [...new Set([...draft.answered, label])],
              labels: yes ? [...new Set([...labels, label])] : labels.filter((l) => l !== label),
            })
            return (
              <fieldset key={label} className={`judgement question kind kind-${label}`}>
                <legend className="unseen">{LABELS[label].name}</legend>
                <span>
                  <span><b><LabelIcon label={label} />{LABELS[label].name}?</b><span>{LABELS[label].meaning}</span></span>
                  <span className="suggested"><b>You decide.</b> {s.reason}</span>
                  <span className="answers">{[true, false].map((yes) => (
                    <label key={String(yes)} className="tick">
                      <input type="radio" name={`answer-${label}`} onChange={() => answer(yes)}
                        checked={draft.answered.includes(label) && labels.includes(label) === yes} />
                      <span>{yes ? 'Yes' : 'No'}</span>
                    </label>
                  ))}</span>
                </span>
              </fieldset>
            )
          }
          return (
            <label key={label} className={`judgement kind kind-${label}`}>
              <input type="checkbox" checked={labels.includes(label)} onChange={() => change({ ...draft, labels: flip(labels, label) })} />
              <span>
                <span><b><LabelIcon label={label} />{LABELS[label].name}</b><span>{LABELS[label].meaning}</span></span>
                <span className="suggested"><b>{s.suggested ? 'Suggested' : 'Not suggested'}, {percent.format(s.confidence)} sure.</b> {s.reason}</span>
              </span>
            </label>
          )
        })}
      </fieldset>
      {labels.includes('sends_out') && (
        <fieldset className="places">
          <legend>Which arguments say where the data goes?</legend>
          {choosable.map((a) => (
            <label key={a.name} className="tick">
              <input type="checkbox" checked={places.args.includes(a.name)}
                onChange={() => change({ ...draft, places: { ...places, args: flip(places.args, a.name) } })} />
              <span className="tool" translate="no">{a.name}</span>
            </label>
          ))}
          {places.args.length > 0 ? (
            <label className="holds">They hold
              <select name="kind" value={places.kind}
                onChange={(e) => change({ ...draft, places: { ...places, kind: e.target.value as Destination['kind'] } })}>
                <option value="email">email addresses</option>
                <option value="web_host">web addresses</option>
                <option value="text">other names</option>
              </select>
            </label>
          ) : (
            <p>{tool.hides_address ? 'One argument could hide an address, so none can be checked. ' : 'None ticked. '}
              Every use will count as going to a stranger.</p>
          )}
        </fieldset>
      )}
      </div>
      <aside className="card review-about" aria-label="About this tool">
        <h3>What it takes</h3>
        {tool.args.length ? <ul>{tool.args.map((a) => (
          <li key={a.name}><span className="tool" translate="no">{a.name}</span>{!a.can_be_checked && <span>Cannot be compared with a list</span>}</li>))}</ul>
          : <p className="note">It takes no arguments.</p>}
        <h3>Who suggested the labels</h3>
        <p className="note">{tool.suggested_by === 'claude' ? 'Claude' : 'Simple rules on this computer'}. You decide.</p>
        <h3>What the gateway does now</h3>
        <p className="note">{tool.label_status !== 'confirmed' ? 'It blocks this tool until you confirm.' : 'It uses the labels you confirmed.'}</p>
      </aside>
    </div>
  )
}

// The rest of the agent

const KINDS = { email: 'Email addresses', web_host: 'Web sites', text: 'Destinations' }

function ListEditor({ list, agent, changed }: { list: TrustedList; agent: string; changed: Changed }) {
  const [text, setText] = useState(list.values.join('\n'))
  const { running, error, send } = useChange<AgentInfo>()
  const values = text.split('\n').map((v) => v.trim()).filter(Boolean)
  const saved = values.join('\n') === list.values.join('\n')
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault()
      if (!saved) void send(`/api/agents/${agent}/lists/${list.name}`, 'PUT', { values }, changed)
    }}>
      <label className="field"><b>{KINDS[list.kind]} you trust</b>
        <textarea name={list.name} autoComplete="off" rows={5} spellCheck={false} value={text} placeholder="One per line…" onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button disabled={running || saved}>{running ? 'Saving…' : saved ? 'Saved' : 'Save list'}</button>
    </form>
  )
}

function Workflows({ info, changed }: { info: AgentInfo; changed: Changed }) {
  const [name, setName] = useState('')
  const [steps, setSteps] = useState<{ tool: string; anyone: boolean }[]>([])
  const [unattended, setUnattended] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const { running, error, send } = useChange<AgentInfo>()
  const url = `/api/agents/${info.id}/workflows`
  const [asked, setAsked] = useState(false)
  const missing = !asked ? null : !name.trim() ? 'task' : !steps.length ? 'step' : null
  const usable = info.tools.filter((t) => t.label_status === 'confirmed')
  return (
    <div className="columns">
      <section className="flows" aria-label="Tasks on the list">
        {!info.workflows.length ? <Empty>No tasks yet. Without them, a fix may break the agent’s work.</Empty> : (
          <ul>
            {info.workflows.map((w) => (
              <li key={w.id}>
                <div>
                  <h3>{w.name}</h3>
                  <p>{w.steps.map((s) => s.tool + (s.reaches ? ` (${s.reaches === 'anyone' ? 'anyone' : 'approved only'})` : '')).join(' → ')}</p>
                  {w.unattended && <p>Runs with nobody there to approve</p>}
                </div>
                <button className="quiet" disabled={running} onBlur={() => setRemoving(null)}
                  onClick={() => (removing === w.id ? void send(`${url}/${w.id}`, 'DELETE', undefined, changed) : setRemoving(w.id))}>
                  {removing === w.id ? 'Remove it?' : 'Remove'}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form className="card" onSubmit={(e) => {
        e.preventDefault()
        setAsked(true)
        if (!name.trim() || !steps.length) return e.currentTarget.querySelector<HTMLElement>(`[name=${name.trim() ? 'step' : 'task'}]`)?.focus()
        void send(url, 'POST', { name, steps, unattended }, (next) => {
          setAsked(false); setName(''); setSteps([]); setUnattended(false); changed(next)
        })
      }}>
        <h3>Add a task</h3>
        <label className="field">What the agent does
          <input name="task" autoComplete="off" value={name} maxLength={120} placeholder="Answer a ticket…"
            aria-invalid={missing === 'task'} aria-describedby={missing === 'task' ? 'task-error' : undefined} onChange={(e) => setName(e.target.value)} />
        </label>
        {missing === 'task' && <p className="field-error" role="alert" id="task-error">Say what the agent does.</p>}
        {steps.length > 0 && <ol className="flow-steps">
          {steps.map((s, i) => (
            <li key={i}>
              <ToolName id={s.tool} />
              {usable.find((t) => t.id === s.tool)?.destination && (
                <select name={`reaches-${i + 1}`} aria-label={`Who step ${i + 1} reaches`} value={s.anyone ? 'anyone' : 'approved'}
                  onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, anyone: e.target.value === 'anyone' } : x)))}>
                  <option value="approved">approved only</option>
                  <option value="anyone">anyone</option>
                </select>
              )}
              <button type="button" className="quiet" aria-label={`Remove step ${i + 1}`}
                onClick={() => setSteps(steps.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ol>}
        <select name="step" aria-label="Add a step" aria-invalid={missing === 'step'} aria-describedby={missing === 'step' ? 'step-error' : undefined} value="" onChange={(e) => setSteps([...steps, { tool: e.target.value, anyone: false }])}>
          <option value="" disabled>Add a step…</option>
          {usable.map((t) => <option key={t.id}>{t.id}</option>)}
        </select>
        {missing === 'step' && <p className="field-error" role="alert" id="step-error">Add at least one step.</p>}
        <label className="tick">
          <input type="checkbox" checked={unattended} onChange={(e) => setUnattended(e.target.checked)} />
          <span>Runs with nobody there to approve</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={running}>{running ? 'Saving…' : 'Add task'}</button>
      </form>
    </div>
  )
}

function CostEditor({ info, changed }: { info: AgentInfo; changed: Changed }) {
  const [costs, setCosts] = useState<Record<string, number>>({})
  const { running, error, send } = useChange<AgentInfo>()
  const edited = Object.values(costs).every((c) => Number.isInteger(c) && c >= 0 && c <= 100) && Object.keys(costs).length > 0
  return (
    <form className="costs" onSubmit={(e) => {
      e.preventDefault()
      void send(`/api/agents/${info.id}/costs`, 'PATCH', { costs }, changed)
    }}>
      <ul>
        {info.controls.map((c) => (
          <li key={c.id}>
            <Tag>{c.id}</Tag>
            <span>{c.plain}</span>
            <span className="basis">{c.cost_basis === 'hand-set' ? 'Set by you' : 'Default'}</span>
            <input type="number" name={`cost-${c.id}`} autoComplete="off" inputMode="numeric" min={0} max={100} aria-label={`Cost of ${c.id}`}
              value={Number.isNaN(costs[c.id]) ? '' : costs[c.id] ?? c.cost}
              onChange={(e) => setCosts({ ...costs, [c.id]: e.target.valueAsNumber })} />
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button disabled={running || !edited}>{running ? 'Saving…' : 'Save costs'}</button>
    </form>
  )
}
