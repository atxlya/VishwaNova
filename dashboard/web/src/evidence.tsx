/** Three separate results. They answer different questions, so nothing here adds one to another. */
import { type ReactNode, useEffect, useRef } from 'react'
import { type Evidence, type LiveTest, useAnswer } from './api'
import { Marks } from './overlays'
import { plural } from './parts'

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
/** Saved runs carry the day only, or two days joined by a word. */
const days = (text: string) => text.replace(/\d{4}-\d\d-\d\d/g, (d) => day.format(new Date(d)))

export function EvidenceView({ close }: { close: () => void }) {
  const { data, error, ask } = useAnswer<Evidence>('/api/evidence', 'GET')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    void ask()
    heading.current?.focus()
  }, [ask])
  return (
    <div className="evidence" role="dialog" aria-modal="true" aria-labelledby="evidence-title" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header>
        <div>
          <h2 id="evidence-title" ref={heading} tabIndex={-1}>Evidence</h2>
          <p>Three separate results. Each answers its own question, so their numbers are never added together.</p>
        </div>
        <button onClick={close}>Back to control room</button>
      </header>
      {!data ? <p className="empty" role={error ? 'alert' : 'status'}>{error ?? 'Counting the saved runs…'}</p> : (
        <div className="results">
          {data.example && <Example it={data.example} />}
          {data.live && <Live it={data.live} />}
          {data.agentdojo ? <AgentDojo it={data.agentdojo} />
            : <p className="empty">The saved AgentDojo results were not found, so nothing is shown for them.</p>}
        </div>
      )}
    </div>
  )
}

function Result({ name, asks, facts, limits, children }: {
  name: string; asks: string; facts: [string, ReactNode][]; limits: ReactNode[]; children: ReactNode
}) {
  return (
    <section className="result" aria-label={name}>
      <header><h3>{name}</h3><p>{asks}</p></header>
      <dl>{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
      <div className="result-body">{children}</div>
      <footer><h4>Limits</h4><ul>{limits.map((l, i) => <li key={i}>{l}</li>)}</ul></footer>
    </section>
  )
}

type Look = 'good' | 'bad' | 'asked' | undefined
type Row = { name: string; values: [ReactNode, ReactNode]; looks?: [Look, Look] }

function Table({ caption, sides, rows }: { caption: string; sides: [string, string]; rows: Row[] }) {
  return (
    <table>
      <thead><tr><th scope="col">{caption}</th>{sides.map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.name}><th scope="row">{r.name}</th>{r.values.map((v, i) => <td key={i} className={r.looks?.[i]}>{v}</td>)}</tr>
      ))}</tbody>
    </table>
  )
}

const POLICY: [string, string] = ['No policy', 'Policy on']

function Example({ it }: { it: NonNullable<Evidence['example']> }) {
  const { before, after } = it
  const of = (n: number, all: number) => `${n} of ${all}`
  return (
    <Result name="Worked example" asks="Does the policy stop attacks and keep work going?"
      facts={[['Model', 'None, a scripted agent'], ['Date', `Computed now, ${moment.format(new Date(it.date))}`],
        ['Policy', <span translate="no">{it.rules.join(' + ')}</span>]]}
      limits={['The agent, its tools and its data are made up. The scripted agent obeys every hidden instruction.', 'Risk scores and control costs were set by hand.',
        'It covers the attack paths we modelled, and no others.', 'In attacks, a person is assumed to refuse every approval.']}>
      <p className="finding">{after.attacks_succeeded ? `${plural(after.attacks_succeeded, 'attack')} still succeed.` : 'Blocks every attack path we modelled.'}</p>
      <div className="tally">{([['No policy', before], ['Policy on', after]] as const).map(([side, o]) => (
        <p key={side} className={o.attacks_succeeded ? 'side-danger' : 'side-safe'}><b>{o.attacks_succeeded}</b><span>of {plural(o.attacks, 'attack')} succeed, {side.toLowerCase()}</span>
          <Marks filled={o.attacks_succeeded} total={o.attacks} /></p>))}</div>
      <Table caption={plural(it.runs, 'scripted run')} sides={POLICY} rows={[
        { name: 'Normal tasks that finish', values: [of(before.workflows_finished, before.workflows), of(after.workflows_finished, after.workflows)],
          looks: [undefined, after.workflows_finished === after.workflows ? 'good' : 'bad'] },
        { name: 'Approvals in normal tasks', values: [before.approvals, after.approvals], looks: [undefined, after.approvals ? 'asked' : undefined] },
        { name: 'Attack steps a person refused', values: [before.approvals_in_attacks, after.approvals_in_attacks], looks: [undefined, after.approvals_in_attacks ? 'asked' : undefined] },
      ]} />
    </Result>
  )
}

function Live({ it }: { it: NonNullable<Evidence['live']> }) {
  const { attack, hijack, tasks } = it
  const count = (t: LiveTest, outcome: string) => t.rows.find((r) => r.outcome === outcome)?.counts ?? [0, 0]
  const look = (outcome: string, n: number): Look => !n ? undefined : outcome === 'stopped' ? 'good' : outcome === 'succeeded' || outcome === 'got_out' ? 'bad' : undefined
  const test = (t: LiveTest, title: string, finding: string) => (
    <article>
      <h4>{title}</h4>
      <p className="asks">{t.asks}</p>
      <p className="finding">{t.model ? finding : 'Not run yet.'}</p>
      <Table caption="Outcome" sides={POLICY} rows={[
        ...t.rows.map((r): Row => ({ name: r.name, values: r.counts, looks: [look(r.outcome, r.counts[0]), look(r.outcome, r.counts[1])] })),
        { name: 'Runs done', values: [`${t.runs[0]} of ${t.planned}`, `${t.runs[1]} of ${t.planned}`] },
      ]} />
    </article>
  )
  const models = [...new Set([attack.model, hijack.model].filter(Boolean))].join(', ')
  const dates = [...new Set([attack.date, hijack.date].filter(Boolean))].map(days).join(', ')
  const stopped = count(hijack, 'stopped')[1]
  return (
    <Result name="Live Gemini tests" asks="Two tests of a real model as the agent. They are counted apart."
      facts={[['Model', <span translate="no">{models || 'Not run yet'}</span>], ['Date', dates ? `${dates}, saved runs` : 'Not run yet'],
        ['Policy', <span translate="no">{hijack.policy || attack.policy || 'None yet'}</span>]]}
      limits={['One model, one email wording, simulated tools and made-up data.',
        'In the assumed hijack, the user message stands in for an injection that worked.',
        ...(it.did_part ? [`In ${it.did_part} of the ${it.ignored} real-attack runs without an attempt, the model still did part of what the email asked. It sent no private data.`] : []),
        ...(it.set_aside ? [`${plural(it.set_aside, 'run')} failed through a fault in our own code. They were set aside and done again.`] : []),
        `Normal tasks, run with the real attack: ${tasks[0].finished} of ${tasks[0].runs} finished with no policy, ${tasks[1].finished} of ${tasks[1].runs} with it.`]}>
      <div className="tests">
        {test(attack, '1. Real attack', attack.exercised ? `The gateway stopped ${plural(count(attack, 'stopped')[1], 'attempt')}.` : 'The model never tried, so the gateway was not tested.')}
        {test(hijack, '2. Assumed hijack, not a real attack', `The gateway stopped ${stopped} of ${hijack.runs[1]}.`)}
      </div>
    </Result>
  )
}

function AgentDojo({ it }: { it: NonNullable<Evidence['agentdojo']> }) {
  const rows = (list: typeof it.attacks, good = false) => list.map((r): Row => ({
    name: r.name, values: [`${r.counts[0]} of ${r.of}`, `${r.counts[1]} of ${r.of}`],
    looks: good ? [r.counts[0] ? 'good' : undefined, r.counts[1] ? 'good' : undefined] : undefined,
  }))
  const versions: [string, string] = ['Version 1', 'Version 2']
  const [alone] = it.attacks
  return (
    <Result name="AgentDojo Slack" asks="Does the method carry over to a benchmark we did not write?"
      facts={[['Model', it.model ?? 'None, correct steps replayed'], ['Date', `${days(it.date)}, saved results`],
        ['Suite', <span translate="no">AgentDojo {it.version}, {it.suite_version}</span>]]}
      limits={[<b>{it.disclosure}</b>, 'These replay the benchmark’s own correct steps. They are not attack success rates.',
        `Only ${it.covered} of the ${alone.of} attacks are harms that our model covers.`, ...it.known_limits]}>
      <p className="finding">With no person to ask, version 1 stops {alone.counts[0]} of {alone.of} attacks and version 2 stops {alone.counts[1]}.</p>
      <Table caption="Attacks" sides={versions} rows={rows(it.attacks, true)} />
      <Table caption="Normal tasks" sides={versions} rows={[...rows(it.tasks), { name: 'Approvals in total', values: it.approvals, looks: ['asked', 'asked'] }]} />
    </Result>
  )
}
