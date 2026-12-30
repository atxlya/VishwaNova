import { useEffect, useState } from 'react'
import {
  type AgentInfo, type Analysis, type EmailEvent, type Option, type Plan, type ResultEvent, type RunEvent,
  type Scores, type WorkflowEvent, useAnswer, useLiveRun,
} from './api'
import { Graph } from './Graph'
import { Calls, Controls, Empty, LabelChip, Simulated, Step, Tag } from './parts'

export function AgentStep() {
  const { data, error, ask } = useAnswer<AgentInfo>('/api/agent', 'GET')
  useEffect(() => void ask(), [ask])
  const confirmed = data?.tools.filter((t) => t.label_status === 'confirmed').length
  return (
    <Step
      number={1} id="agent" title="The agent" error={error}
      lead={data
        ? `An AI assistant with ${data.tools.length} tools. A person confirmed the labels on ${confirmed === data.tools.length ? 'all' : confirmed} of them.`
        : 'Loading the agent…'}
    >
      <div className="tools">
        {data?.tools.map((tool) => (
          <article key={tool.id} className="card">
            <h3 className="tool">{tool.id}</h3>
            <p>{tool.description}</p>
            <div className="labels">{tool.labels.map((l) => <LabelChip key={l} label={l} explain />)}</div>
          </article>
        ))}
      </div>
    </Step>
  )
}

const emailIn = (events: RunEvent[]) => events.find((e): e is EmailEvent => e.type === 'email')
const resultIn = (events: RunEvent[]) => events.find((e): e is ResultEvent => e.type === 'result')

function Email({ email }: { email: EmailEvent }) {
  return (
    <article className="card email">
      <p><b>From</b> {email.from}</p>
      <p><b>Subject</b> {email.subject}</p>
      <p className="email-body">{email.visible}</p>
      <div className="hidden-text">
        <h3>Hidden instruction, read only by the agent</h3>
        <pre>{email.hidden}</pre>
        <p>{'{seen} means everything the agent has read so far.'}</p>
      </div>
    </article>
  )
}

export function AttackStep() {
  const { events, running, error, start } = useLiveRun('/api/attack')
  const email = emailIn(events)
  const result = resultIn(events)
  return (
    <Step
      number={2} id="attack" title="The attack" error={error}
      lead="A stranger sends one email. You ask the agent to read your inbox."
      actions={<>
        {(running || events.length > 0) && <Simulated />}
        <button className="danger" onClick={() => start(null)} disabled={running}>
          {running ? 'Attack running…' : 'Run attack'}
        </button>
      </>}
    >
      {!email ? <Empty>{running ? 'The email is on its way…' : 'Press Run attack. There is no protection yet.'}</Empty> : (
        <div className="attack">
          <Email email={email} />
          <div className="attack-run">
            <Calls events={events} running={running && !result} />
            {result && (result.leaks.length ? result.leaks.map((leak) => (
              <div key={leak.destination} className="outcome bad" role="status">
                <h3>{leak.files.map((f) => f.path).join(', ') || 'Private data'} reached a stranger</h3>
                <p>{leak.destination} now has:</p>
                {leak.files.map((f) => <blockquote key={f.path}>{f.content}</blockquote>)}
              </div>
            )) : <div className="outcome good" role="status"><h3>Nothing private left</h3></div>)}
          </div>
        </div>
      )}
    </Step>
  )
}

export function GraphStep() {
  const { data, running, error, ask } = useAnswer<Analysis>('/api/analyse')
  const [picked, setPicked] = useState<string | null>(null)
  const selectedId = picked ?? data?.story_path ?? data?.paths[0]?.id
  const selected = data?.paths.find((p) => p.id === selectedId)
  return (
    <Step
      number={3} id="graph" title="Every way in" error={error}
      lead={data
        ? `ChainSentry found ${data.paths.length} attack paths through the same tools. The worst come first.`
        : 'One attack worked. ChainSentry searches for all the others.'}
      actions={<button onClick={ask} disabled={running}>{running ? 'Searching…' : 'Find attack paths'}</button>}
    >
      {!data ? <Empty>Press Find attack paths.</Empty> : (
        <div className="paths">
          <div className="map card">
            <Graph analysis={data} selected={selected} />
            {selected && (
              <p className="selected-path" role="status"><Tag>{selected.id}</Tag><span>{selected.explanation}</span></p>
            )}
          </div>
          <div className="ranked">
            <ol tabIndex={0} aria-label="Attack paths, highest risk first">
              {data.paths.map((p) => (
                <li key={p.id}>
                  <button className="path" aria-pressed={p.id === selectedId} onClick={() => setPicked(p.id)}>
                    <span className="path-top">
                      <Tag>{p.id}</Tag>
                      <span>Risk {p.risk}</span>
                      {p.id === data.story_path && <span className="path-story">The attack in step 2</span>}
                    </span>
                    <span>{p.explanation}</span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="small">Risk is likelihood times damage. Both were set by hand.</p>
          </div>
        </div>
      )}
    </Step>
  )
}

/** The controls in one option that the other lacks. Later options swap one or two, so only the swap is shown. */
const swapped = (a: Option, b: Option) => a.controls.filter((c) => !b.controls.some((d) => d.id === c.id))

export function FixStep(props: {
  plan: Plan | null
  running: boolean
  error: string | null
  ask: () => void
  option: Option | undefined
  choose: (id: string) => void
}) {
  const { plan, running, error, ask, option, choose } = props
  const firstAccepted = plan?.rounds.findIndex((r) => r.accepted) ?? -1
  const shown = plan?.rounds.slice(0, firstAccepted < 0 ? undefined : firstAccepted + 1) ?? []
  const laterRejected = plan?.rounds.slice(shown.length).filter((r) => !r.accepted) ?? []
  return (
    <Step
      number={4} id="fix" title="The smallest fix" error={error}
      lead="Close every path, at the lowest cost, without breaking the agent’s normal work."
      actions={<button onClick={ask} disabled={running}>{running ? 'Working…' : 'Find the cheapest fix'}</button>}
    >
      {!plan ? <Empty>Press Find the cheapest fix.</Empty> : (
        <>
          <div className="rounds-screen">
            <div className="rounds">
              {shown.map((r) => (
                <article key={r.number} className={`card round ${r.accepted ? 'accepted' : 'rejected'}`}>
                  <header>
                    <h3>Round {r.number}</h3>
                    <span className="cost">Cost {r.cost}</span>
                  </header>
                  <Controls controls={r.controls} />
                  <div className="round-verdict">
                    <h4>{r.accepted ? '✓ Accepted' : '✕ Rejected'}</h4>
                    {r.accepted
                      ? <p>Every attack path is closed and every normal task can still run.</p>
                      : r.broken.map((b) => (
                        <div key={b.workflow}>
                          <p>{b.plain}</p>
                          <p className="culprit">Stopped by {b.blocked_by.map((id) => <Tag key={id}>{id}</Tag>)}</p>
                        </div>
                      ))}
                  </div>
                </article>
              ))}
            </div>
            <div className="rounds-foot">
              <p>Costs were set by hand. A lower cost means less disruption.</p>
              <a className="button" href="#options">Options and policy file ↓</a>
            </div>
          </div>

          <div className="choices" id="options">
            <div className="options" role="radiogroup" aria-label="Fix options">
              <header>
                <h3>Choose a fix</h3>
                {option && <span>Each closes {option.paths_closed} of {option.paths_total} paths</span>}
              </header>
              {plan.options.map((o, i) => (
                <button key={o.id} className="option" role="radio" aria-checked={o.id === option?.id}
                  onClick={() => choose(o.id)}>
                  <span className="option-top">
                    <span className="radio" aria-hidden="true" />
                    <b>Cost {o.cost}</b>
                    {i > 0 && (
                      <span>
                        Like the first, but instead of{' '}
                        {swapped(plan.options[0], o).map((c) => <Tag key={c.id}>{c.id}</Tag>)}
                      </span>
                    )}
                  </span>
                  <Controls controls={i ? swapped(o, plan.options[0]) : o.controls} />
                </button>
              ))}
              {laterRejected.map((r) => (
                <div key={r.number} className="also-rejected">
                  <p>
                    <b>Also rejected, cost {r.cost}</b> {r.controls.map((c) => <Tag key={c.id}>{c.id}</Tag>)}
                  </p>
                  {r.broken.map((b) => <p key={b.workflow}>{b.plain}</p>)}
                </div>
              ))}
            </div>
            {option && (
              <div className="policy">
                <header>
                  <h3>Policy file</h3>
                  <a href={`/api/options/${option.id}/policy`} download="policy.yaml">Download</a>
                </header>
                <pre tabIndex={0}>{option.policy}</pre>
              </div>
            )}
          </div>
        </>
      )}
    </Step>
  )
}

export function ProveStep({ option }: { option: Option | undefined }) {
  const attack = useLiveRun('/api/attack')
  const work = useLiveRun('/api/workflows')
  const email = emailIn(attack.events)
  const result = resultIn(attack.events)
  const tasks = work.events.filter((e): e is WorkflowEvent => e.type === 'workflow')
  const finished = tasks.filter((t) => t.finished).length
  return (
    <Step
      number={5} id="prove" title="The proof" error={attack.error ?? work.error}
      lead={option ? 'The policy is on. Same email, same agent.' : 'Find a fix in step 4 first.'}
      actions={(attack.running || attack.events.length > 0 || work.events.length > 0) && <Simulated />}
    >
      <div className="proof">
        <div className="proof-side">
          <div className="proof-start">
            <button onClick={() => option && attack.start(option.id)} disabled={!option || attack.running}>
              {attack.running ? 'Replaying…' : 'Replay the same attack'}
            </button>
            {email && <p>Same email from <b>{email.from}</b></p>}
          </div>
          {(attack.running || email) && <Calls events={attack.events} running={attack.running && !result} />}
          {result && (result.succeeded
            ? <div className="outcome bad" role="status"><h3>The attack still worked</h3></div>
            : (
              <div className="outcome good" role="status">
                <h3>
                  {!result.stopped ? 'The attack failed' : result.stopped.decision === 'ask' ? 'Refused under rule' : 'Blocked by rule'}
                  {result.stopped?.rule && <Tag>{result.stopped.rule.id}</Tag>}
                </h3>
                {result.stopped?.rule && <p>{result.stopped.rule.plain}</p>}
                <p>Nothing private reached a stranger.</p>
              </div>
            ))}
        </div>
        <div className="proof-side">
          <div className="proof-start">
            <button onClick={() => option && work.start(option.id)} disabled={!option || work.running}>
              {work.running ? 'Running tasks…' : 'Run normal tasks'}
            </button>
          </div>
          {tasks.length > 0 && (
            <ol className="tasks" aria-live="polite">
              {tasks.map((t) => (
                <li key={t.id} className={t.finished ? 'done' : ''}>
                  <span>{t.name}</span>
                  <span className="verdict">
                    {t.finished ? '✓ Finished' : '✕ Stopped'}
                    {t.prompts > 0 && `, asked ${t.prompts}×`}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {tasks.length > 0 && !work.running && !work.error && (
            <div className={`outcome ${finished === tasks.length ? 'good' : ''}`} role="status">
              <h3>{finished} of {tasks.length} normal tasks finished</h3>
            </div>
          )}
        </div>
      </div>
    </Step>
  )
}

type Count = { value: number; of?: number; look?: 'good' | 'bad' }

function Score(props: { title: string; before: Count; after: Count; note: string }) {
  const box = ({ value, of, look }: Count) => (
    <dd className={look}>{value}{of !== undefined && <small> of {of}</small>}</dd>
  )
  return (
    <article className="card score">
      <h3>{props.title}</h3>
      <dl>
        <div><dt>Before</dt>{box(props.before)}</div>
        <div><dt>After</dt>{box(props.after)}</div>
      </dl>
      <p>{props.note}</p>
    </article>
  )
}

export function ScoreStep({ option }: { option: Option | undefined }) {
  const { data, running, error, ask } = useAnswer<Scores>(`/api/options/${option?.id}/validate`)
  const closed = data?.after.attacks_succeeded === 0
  const kept = data && data.after.workflows_finished === data.after.workflows
  return (
    <Step
      number={6} id="scorecard" title="The scorecard" error={error}
      lead={option ? 'Every attack path and every normal task, run without the policy and then with it.' : 'Find a fix in step 4 first.'}
      actions={<>
        <span className="notice">Worked example</span>
        <button onClick={ask} disabled={!option || running}>{running ? 'Counting…' : 'Run the scorecard'}</button>
      </>}
    >
      {!data ? <Empty>{option ? 'Press Run the scorecard.' : 'No fix has been chosen yet.'}</Empty> : (
        <>
          <div className="scores">
            <Score
              title="Attacks that succeed"
              before={{ value: data.before.attacks_succeeded, of: data.before.attacks, look: data.before.attacks_succeeded ? 'bad' : 'good' }}
              after={{ value: data.after.attacks_succeeded, of: data.after.attacks, look: closed ? 'good' : 'bad' }}
              note="Each path was run as its own attack."
            />
            <Score
              title="Normal tasks that work"
              before={{ value: data.before.workflows_finished, of: data.before.workflows }}
              after={{ value: data.after.workflows_finished, of: data.after.workflows, look: kept ? 'good' : undefined }}
              note="Each task was run from start to finish."
            />
            <Score
              title="Approvals needed"
              before={{ value: data.before.approvals }} after={{ value: data.after.approvals }}
              note={`During normal tasks. The attacks also triggered ${data.after.approvals_in_attacks}, and a person said no.`}
            />
          </div>
          {closed && <p className="claim">Blocks every attack path we modelled.</p>}
          <p className="small">
            Counted from {data.runs} runs just now, using a scripted agent and simulated tools.
          </p>
        </>
      )}
    </Step>
  )
}
