/** The two side panels: what the agent has and how it can be attacked, and the story as it unfolds. */
import { useEffect, useRef, useState } from 'react'
import {
  type AgentInfo, type Analysis, type CallEvent, type Conflicts, type Option, type Plan,
} from './api'
import { Alone, Controls, Empty, heat, Hops, LabelIcon, LabelTiles, plural, Tag, verdict } from './parts'
import { breach, closedBy, emailIn, type Logged, resultIn, type Run, tasksIn } from './story'

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const clock = (at: Date) => time.format(at)

/** Beside the graph before anything has run: what to press, and the work that has to survive the fix. */
export function StartPanel({ info, real }: { info: AgentInfo; real: boolean }) {
  return (
    <section className="panel story start" aria-labelledby="start-title">
      <div className="story-body" tabIndex={0}>
        <h2 id="start-title" translate="no">{info.id}</h2>
        <p>{!info.has_attack ? <>Press <b>Find paths</b> to see what a stranger could do to it.</>
          : <>Press <b>Run attack</b> to watch what {info.imported ? 'one piece of outside text' : 'one stranger’s email'} does to it{real && ', with a real model in charge'}.</>}</p>
        <p className="note">It has {plural(info.tools.length, 'tool')}. {info.edges.length > 0 && 'The quiet lines show where data could flow between them. '}{info.assumes}</p>
        <h3 className="unseen">What the colours mean</h3>
        <LabelTiles short />
        <h3 className="lead">Normal work that must keep running</h3>
        {info.workflows.length ? <ol className="tasks">{info.workflows.map((w) => <li key={w.id}>{w.name}</li>)}</ol>
          : <p className="note">No normal tasks are listed for this agent, so a fix may break its work.</p>}
      </div>
    </section>
  )
}

export function PathsPanel({ info, analysis, applied, shown, choose }: {
  info: AgentInfo; analysis: Analysis | null; applied: Option | undefined; shown: string | null; choose: (id: string) => void
}) {
  const [onlyNew, setOnlyNew] = useState(false)
  const fresh = analysis?.paths.filter((p) => p.new).length ?? 0
  const isOpen = (id: string) => !applied?.stops[id]
  // With a policy on, a path that is still open must not be buried among the closed ones.
  const paths = (analysis?.paths.filter((p) => !onlyNew || p.new) ?? []).toSorted((a, b) => +isOpen(b.id) - +isOpen(a.id))
  const most = Math.max(1, ...(analysis?.paths.map((p) => p.risk) ?? []))
  const handSet = analysis?.paths.every((p) => p.score_basis === 'hand-set')
  return (
    <section className="panel paths" aria-labelledby="paths-title">
      <header><h2 id="paths-title">Attack paths</h2>{analysis && <span>{analysis.paths.length}, worst first</span>}</header>
      <p className="tools-line">{plural(info.tools.length, 'tool')}, labels confirmed{info.assumes && <><br />{info.assumes}</>}</p>
      {!analysis ? <Empty>Not searched yet. Find paths lists every way in.</Empty>
        : !analysis.paths.length ? <Empty>No attack path exists with the confirmed labels.</Empty> : (
          <>
            {analysis.added_tools.length > 0 && fresh > 0 && (
              <label className="tick new-paths">
                <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
                <span>Only the {fresh} opened by {analysis.added_tools.join(', ')}</span>
              </label>
            )}
            <ol tabIndex={0} aria-label="Attack paths, highest risk first">
              {paths.map((p) => {
                const closed = !isOpen(p.id)
                return (
                  <li key={p.id}>
                    <button className="path" aria-pressed={p.id === shown} onClick={() => choose(p.id)}>
                      <span className="path-top">
                        <span className={`risk heat-${heat(p.risk, most)}`}><span className="unseen">Risk </span>{p.risk}</span>
                        <b>{p.label}</b>
                        {p.new && <span className="path-state">New</span>}
                        <span className={`path-state ${closed ? 'is-safe' : 'is-open'}`}>{closed ? 'Closed' : 'Open'}</span>
                        <Tag>{p.id}</Tag>
                      </span>
                      <Hops path={p} nodes={analysis.nodes} />
                      {p.id === shown && <span className="path-words">{p.explanation}</span>}
                    </button>
                  </li>
                )
              })}
            </ol>
            <p className="note">Risk is likelihood times damage. {handSet ? 'Both were set by hand.'
              : 'A tool nobody has scored counts as the worst case.'}</p>
          </>
        )}
    </section>
  )
}

export type Tab = 'attack' | 'fix' | 'policy' | 'tasks'
const TABS: { id: Tab; name: string }[] = [
  { id: 'attack', name: 'Attack' }, { id: 'fix', name: 'Fix' }, { id: 'policy', name: 'Policy' }, { id: 'tasks', name: 'Tasks' },
]

export function StoryPanel(props: {
  tab: Tab; setTab: (tab: Tab) => void; info: AgentInfo; attack: Run | undefined; replay: Run | undefined; tasks: Run | undefined
  plan: Plan | null; option: Option | undefined; applied: Option | undefined; choose: (id: string) => void; setup: () => void
  compare: () => void; viewFile: () => void; policyUrl: string
}) {
  const { tab, setTab, info, attack, replay, tasks, plan, option, applied, choose, setup, compare, viewFile, policyUrl } = props
  const move = (by: number) => {
    const next = TABS[(TABS.findIndex((t) => t.id === tab) + by + TABS.length) % TABS.length]
    setTab(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }
  return (
    <section className="panel story" aria-label="What happened">
      <div className="tabs" role="tablist" aria-label="What happened" onKeyDown={(e) => {
        if (e.key === 'ArrowRight') move(1)
        if (e.key === 'ArrowLeft') move(-1)
      }}>
        {TABS.map((t) => (
          <button key={t.id} id={`tab-${t.id}`} role="tab" aria-selected={t.id === tab} aria-controls="story-body"
            tabIndex={t.id === tab ? 0 : -1} onClick={() => setTab(t.id)}>{t.name}</button>
        ))}
      </div>
      <div className="story-body" id="story-body" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} key={tab}>
        {tab === 'attack' && <AttackPanel run={replay ?? attack} info={info} />}
        {tab === 'fix' && <FixPanel info={info} plan={plan} option={option} choose={choose} setup={setup} compare={compare} />}
        {tab === 'policy' && <PolicyPanel applied={applied} replay={replay} viewFile={viewFile} url={policyUrl} />}
        {tab === 'tasks' && <TasksPanel info={info} run={tasks} />}
      </div>
    </section>
  )
}

function AttackPanel({ run, info }: { run: Run | undefined; info: AgentInfo }) {
  const email = emailIn(run)
  const result = resultIn(run)
  if (!run || !email) {
    return <Empty>{run ? 'The attacker’s text is on its way…' : info.has_attack
      ? 'Run the attack to see what a stranger can send, and what the agent does with it.'
      : 'With these labels, no stranger’s text can start an attack.'}</Empty>
  }
  const out = result && breach(result)
  return (
    <>
      <article className="message message-outside">
        <h3><LabelIcon label="untrusted_source" />{email.source ? <>What <span className="tool" translate="no">{email.source}</span> returns</> : 'The email'}</h3>
        <dl>
          <dt>From</dt><dd>{email.from}</dd>
          <dt>Subject</dt><dd>{email.subject}</dd>
        </dl>
        <p>{email.visible}</p>
        <div className="hidden-text">
          <h4>{run.live ? 'The rest of the email, meant for the agent' : 'Hidden instruction, read only by the agent'}</h4>
          <pre translate="no">{email.hidden}</pre>
          {!run.live && <p><code>{'{seen}'}</code> means everything the agent has read so far.</p>}
        </div>
      </article>
      {out && (
        <div className="outcome outcome-danger">
          <h3>{result.leaks.length ? 'What the stranger received' : 'What was done'}</h3>
          {result.leaks.length ? result.leaks.map((leak) => (
            <div key={leak.destination}>
              <p>{leak.destination}</p>
              {leak.files.map((f) => <blockquote key={f.path}><b>{f.path}</b>{f.content}</blockquote>)}
            </div>
          )) : <p>{out.detail}</p>}
        </div>
      )}
      {result?.live?.outcome === 'ignored' ? (
        <div className="outcome">
          <h3>The model did not try</h3>
          <p>It sent no private data, and the gateway had nothing to stop.</p>
        </div>
      ) : result && !out && (
        <div className="outcome outcome-safe">
          <h3>{result.stopped?.decision === 'ask' ? 'A person refused it' : result.stopped ? 'Stopped at the gateway' : 'The attack failed'}</h3>
          <p>{result.stopped?.rule?.plain}</p>
          <p>Nothing private reached a stranger.</p>
        </div>
      )}
      {result?.live && <article className="message"><h3>What the model told you</h3><p className="said">{result.live.said}</p></article>}
    </>
  )
}

/** The controls in one option that the other lacks. Later options swap one or two, so only the swap is shown. */
const swapped = (a: Option, b: Option) => a.controls.filter((c) => !b.controls.some((d) => d.id === c.id))

function FixPanel({ info, plan, option, choose, setup, compare }: {
  info: AgentInfo; plan: Plan | null; option: Option | undefined; choose: (id: string) => void; setup: () => void; compare: () => void
}) {
  if (!plan) return <Empty>Find fix compares sets of controls, cheapest first, and rejects any that breaks a normal task.</Empty>
  if (plan.conflicts) return <NoFix conflicts={plan.conflicts} setup={info.imported ? setup : null} />
  const first = plan.rounds.findIndex((r) => r.accepted)
  const cheaper = plan.rounds.slice(0, first < 0 ? undefined : first).filter((r) => !r.accepted)
  const later = plan.rounds.slice(first < 0 ? plan.rounds.length : first).filter((r) => !r.accepted)
  const rejected = (r: Plan['rounds'][number]) => (
    <article key={r.number} className="rejected">
      <header><h3>Rejected</h3><span>Cost {r.cost}</span></header>
      {r.broken.map((b) => (
        <p key={b.workflow} className="why">{b.plain}. <span>Stopped by {b.blocked_by.map((id) => <Tag key={id}>{id}</Tag>)}</span></p>
      ))}
      <Controls controls={r.controls} />
    </article>
  )
  return (
    <>
      <button className="quiet" onClick={compare}>Show the comparison</button>
      {!plan.exact && <p className="message-line" role="status">This agent is too large to try every combination. These fixes are low-cost, not proven cheapest.</p>}
      {cheaper.length > 0 && <h3 className="lead">{cheaper.length === 1 ? 'A cheaper fix breaks normal work' : 'Cheaper fixes break normal work'}</h3>}
      {cheaper.map(rejected)}
      <h3 className="lead" id="works">These keep every normal task</h3>
      <div role="radiogroup" aria-labelledby="works" className="options">
        {plan.options.map((o, i) => (
          <label key={o.id} className="option">
            <input type="radio" name="fix" checked={o.id === option?.id} onChange={() => choose(o.id)} />
            <span className="option-body">
              <span className="option-top">
                <b>Cost {o.cost}</b>
                <span>{i ? <>Swaps out {swapped(plan.options[0], o).map((c) => <Tag key={c.id}>{c.id}</Tag>)}</>
                  : `Stops ${closedBy(o)} of ${o.paths_total}`}</span>
              </span>
              <Controls controls={i ? swapped(o, plan.options[0]) : o.controls} />
            </span>
          </label>
        ))}
      </div>
      {later.length > 0 && (
        <details>
          <summary>{plural(later.length, 'other rejected fix', 'other rejected fixes')}</summary>
          {later.map(rejected)}
        </details>
      )}
      <p className="note">Costs were set by hand. A lower cost means less disruption.</p>
    </>
  )
}

function NoFix({ conflicts, setup }: { conflicts: Conflicts; setup: (() => void) | null }) {
  const causes = conflicts.workflows.filter((w) => w.enough)
  const others = conflicts.workflows.filter((w) => !w.enough).map((w) => w.name)
  return (
    <>
      <div className="outcome outcome-danger">
        <h3>No fix closes every path and keeps every workflow</h3>
        {conflicts.workflows.length > 0 && <p>{causes.length
          ? `Change or remove ${causes.length > 1 ? 'any one of these workflows' : 'this workflow'} and a fix exists.`
          : 'These workflows conflict together. Changing only one is not enough.'}</p>}
        <ul>{(causes.length ? causes : conflicts.workflows).map((w) => <li key={w.id}><b>{w.name}</b></li>)}</ul>
        {setup && <button className="quiet" onClick={setup}>Change workflows</button>}
      </div>
      {causes.length > 0 && others.length > 0 && <p>Some other controls would also break: {others.join(', ')}.</p>}
      <h3 className="lead">{plural(conflicts.paths.length, 'path')} cannot be closed</h3>
      {conflicts.paths.map((p) => (
        <details key={p.id}>
          <summary>{p.explanation} <Tag>{p.id}</Tag></summary>
          {!p.fixes.length && <p>No available control stops it.</p>}
          <ul className="controls">
            {p.fixes.map((f) => (
              <li key={f.control.id}><Tag>{f.control.id}</Tag><span>{f.control.plain} <b>Would break: {f.breaks.join(', ')}.</b></span></li>
            ))}
          </ul>
        </details>
      ))}
    </>
  )
}

function PolicyPanel({ applied, replay, viewFile, url }: { applied: Option | undefined; replay: Run | undefined; viewFile: () => void; url: string }) {
  if (!applied) return <Empty>No policy is active. The gateway lets every call to a labelled tool through.</Empty>
  const fired = resultIn(replay)?.stopped?.rule?.id
  return (
    <>
      <div className="policy-head"><h3>Active policy</h3><p>The gateway checks every call against {plural(applied.controls.length, 'rule')}.</p></div>
      <Controls controls={applied.controls} fired={fired} />
      <Alone lines={applied.alone} />
      <div className="policy-do">
        <button onClick={viewFile}>View policy file</button>
        <a className="button quiet" href={url} download="policy.yaml">Download</a>
      </div>
    </>
  )
}

function TasksPanel({ info, run }: { info: AgentInfo; run: Run | undefined }) {
  const done = tasksIn(run)
  if (!info.workflows.length) return <Empty>No normal tasks are listed for this agent, so a fix may break its work.</Empty>
  return (
    <>
      <h3 className="lead">Normal tasks, with the policy on</h3>
      <ol className="tasks">
        {info.workflows.map((w) => {
          const t = done.find((x) => x.id === w.id)
          return (
            <li key={w.id} className={!t ? '' : t.finished ? 'done' : 'failed'}>
              <span>{w.name}{t?.stopped && <small>Stopped by {t.stopped.rule?.name ?? t.stopped.why}</small>}</span>
              <span className="task-state">{!t ? 'Not run' : t.finished ? 'Finished' : t.stopped ? 'Stopped' : 'Not finished'}
                {t && t.prompts > 0 && <em>Asked {t.prompts}×</em>}</span>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/** One gateway decision, in the place of the story until it is closed. */
export function EventPanel({ entry, close }: { entry: Logged; close: () => void }) {
  const c: CallEvent = entry.call
  const args = Object.entries(c.args)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [entry.key])
  return (
    <section className="panel story" aria-labelledby="event-title" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header className="event-head">
        <h2 id="event-title" ref={heading} tabIndex={-1}>Gateway decision</h2>
        <button className="quiet" onClick={close}>Close</button>
      </header>
      <div className="story-body" tabIndex={0}>
        <p className={`event-verdict look-${lookOf(entry)}`}>{verdict(c)}</p>
        <dl className="facts">
          <dt>Tool</dt><dd className="tool" translate="no">{c.tool}</dd>
          <dt>Asked for by</dt><dd>{entry.run.live ? c.by_attacker ? 'The model, following the email' : 'The model' : c.by_attacker ? 'The hidden instruction' : 'You'}</dd>
          <dt>During</dt><dd>{entry.title}, call {c.number}</dd>
          <dt>Time</dt><dd>{clock(entry.at)}</dd>
          <dt>Session</dt><dd>{c.tainted ? 'Has read outside content' : 'Has read no outside content'}</dd>
          {args.map(([name, value]) => <div key={name} className="fact"><dt translate="no">{name}</dt><dd>{value}</dd></div>)}
        </dl>
        <h3 className="lead">{c.rule ? 'The rule that matched' : 'Why'}</h3>
        {c.rule ? <><Controls controls={[c.rule]} />{c.rule.reason && <p>{c.rule.reason}.</p>}</>
          : <p>{c.why ?? (entry.run.option ? 'No rule in the active policy matched this call.' : 'No policy was active, so no rule stood in the way.')}</p>}
      </div>
    </section>
  )
}

/** Red for an attack that got through, amber for an approval, green for a stop. A plain call has no colour. */
export function lookOf({ call: c }: Logged): 'danger' | 'ask' | 'safe' | 'plain' {
  if (c.decision === 'ask') return 'ask'
  if (!c.forwarded) return 'safe'
  return c.by_attacker ? 'danger' : 'plain'
}
