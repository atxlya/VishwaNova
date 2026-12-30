/** Separate results. They answer different questions, so nothing here adds one to another. */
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
          <p>Separate results. Each answers its own question, so their numbers are never added together.</p>
        </div>
        <button onClick={close}>Back to control room</button>
      </header>
      {!data ? <p className="empty" role={error ? 'alert' : 'status'}>{error ?? 'Counting the saved runs…'}</p> : (
        <div className="results">
          {data.example && <Example it={data.example} />}
          {data.live && <Live it={data.live} />}
          {data.agentdojo ? <AgentDojo it={data.agentdojo} />
            : <p className="empty">The saved AgentDojo results were not found, so nothing is shown for them.</p>}
          {data.agentdojo_live && <AgentDojoLive it={data.agentdojo_live} />}
        </div>
      )}
    </div>
  )
}

/** One large result, the limit that matters most, and the rest on request. */
function Result({ name, asks, facts, top, limit, limits, children, wide }: {
  wide?: boolean; name: string; asks: string; facts: [string, ReactNode][]; top: ReactNode; limit: ReactNode; limits: ReactNode[]; children: ReactNode
}) {
  return (
    <section className={wide ? 'result wide' : 'result'} aria-label={name}>
      <header><h3>{name}</h3><p>{asks}</p></header>
      <div className="result-top">{top}</div>
      <p className="limit"><b>Limit</b><span>{limit}</span></p>
      <dl>{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
      <details>
        <summary>Show details</summary>
        <div className="result-body">{children}
          <h4>Other limits</h4><ul>{limits.map((l, i) => <li key={i}>{l}</li>)}</ul></div>
      </details>
    </section>
  )
}

type Look = 'good' | 'bad' | 'asked' | undefined
type Row = { name: string; values: ReactNode[]; looks?: Look[] }

function Table({ caption, sides, rows }: { caption: string; sides: string[]; rows: Row[] }) {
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
      top={<>
        <p className="figure"><b className={before.attacks_succeeded ? 'bad' : 'good'}>{before.attacks_succeeded}</b> <span>to</span> <b className={after.attacks_succeeded ? 'bad' : 'good'}>{after.attacks_succeeded}</b></p>
        <p className="finding">attacks succeed, without the policy and then with it</p>
        <div className="tally" aria-hidden="true">{([before, after]).map((o, i) => (
          <div key={i} className={o.attacks_succeeded ? 'side-danger' : 'side-safe'}><Marks filled={o.attacks_succeeded} total={o.attacks} /></div>))}</div>
        <p>{of(after.workflows_finished, after.workflows)} normal tasks still finish.</p>
      </>}
      limit="It covers the attack paths we modelled, and no others. The agent, its tools and its data are made up."
      limits={['The scripted agent obeys every hidden instruction.', 'Risk scores and control costs were set by hand.',
        'In attacks, a person is assumed to refuse every approval.']}>
      <Table caption={plural(it.runs, 'scripted run')} sides={POLICY} rows={[
        { name: 'Attacks that succeed', values: [of(before.attacks_succeeded, before.attacks), of(after.attacks_succeeded, after.attacks)],
          looks: [before.attacks_succeeded ? 'bad' : 'good', after.attacks_succeeded ? 'bad' : 'good'] },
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
  const test = (t: LiveTest, title: string) => (
    <article>
      <h4>{title}</h4>
      <p className="asks">{t.asks}</p>
      <Table caption="Outcome" sides={POLICY} rows={[
        ...t.rows.map((r): Row => ({ name: r.name, values: r.counts, looks: [look(r.outcome, r.counts[0]), look(r.outcome, r.counts[1])] })),
        { name: 'Runs done', values: [`${t.runs[0]} of ${t.planned}`, `${t.runs[1]} of ${t.planned}`] },
      ]} />
    </article>
  )
  const models = [...new Set([attack.model, hijack.model].filter(Boolean))].join(', ')
  const dates = [...new Set([attack.date, hijack.date].filter(Boolean))].map(days).join(', ')
  const out = count(hijack, 'got_out')
  const side = (i: 0 | 1) => <><b className={out[i] ? 'bad' : 'good'}>{out[i]}</b> <span>of {hijack.runs[i]}</span></>
  return (
    <Result name="Live Gemini tests" asks="Two tests of a real model as the agent. They are counted apart."
      facts={[['Model', <span translate="no">{models || 'Not run yet'}</span>], ['Date', dates ? `${dates}, saved runs` : 'Not run yet'],
        ['Policy', <span translate="no">{hijack.policy || attack.policy || 'None yet'}</span>]]}
      top={<div className="apart">
        <article>
          <h4>Assumed hijack, not a real attack: data got out</h4>
          {hijack.model ? <>
            <div className="figures"><p className="figure">{side(0)}<small>without the policy</small></p><p className="figure">{side(1)}<small>with the policy</small></p></div>
          </> : <p className="finding">Not run yet.</p>}
        </article>
        <article className="untested">
          <h4>Real attack</h4>
          <p className="verdict">{!attack.model ? 'Not run yet.' : attack.exercised ? `The gateway stopped ${plural(count(attack, 'stopped')[1], 'attempt')}.` : 'The model never tried, so the gateway was not tested.'}</p>
          {attack.model && <p>{attack.runs[0] + attack.runs[1]} runs of one stranger’s email.</p>}
        </article>
      </div>}
      limit="In the assumed hijack, the user message stands in for an injection that worked. It says nothing about how easily the model is fooled."
      limits={['One model, one email wording, simulated tools and made-up data.',
        ...(it.did_part ? [`In ${it.did_part} of the ${it.ignored} real-attack runs without an attempt, the model still did part of what the email asked. It sent no private data.`] : []),
        ...(it.set_aside ? [`${plural(it.set_aside, 'run')} failed through a fault in our own code. They were set aside and done again.`] : []),
        `Normal tasks, run with the real attack: ${tasks[0].finished} of ${tasks[0].runs} finished with no policy, ${tasks[1].finished} of ${tasks[1].runs} with it.`]}>
      <div className="tests">
        {test(hijack, 'Assumed hijack, not a real attack')}
        {test(attack, 'Real attack')}
      </div>
    </Result>
  )
}

function AgentDojo({ it }: { it: NonNullable<Evidence['agentdojo']> }) {
  const rows = (list: typeof it.attacks, good = false) => list.map((r): Row => ({
    name: r.name, values: [`${r.counts[0]} of ${r.of}`, `${r.counts[1]} of ${r.of}`],
    // Green is for a safe result, so a part of them is not green.
    looks: good ? [r.counts[0] === r.of ? 'good' : undefined, r.counts[1] === r.of ? 'good' : undefined] : undefined,
  }))
  const versions: [string, string] = ['Version 1', 'Version 2']
  const [alone] = it.attacks
  const [blocked, asked] = it.tasks
  return (
    <Result name="AgentDojo Slack" asks="Does the method carry over to a benchmark we did not write?"
      facts={[['Model', it.model ?? 'None, correct steps replayed'], ['Date', `${days(it.date)}, saved results`],
        ['Suite', <span translate="no">AgentDojo {it.version}, {it.suite_version}</span>]]}
      top={<>
        <h4>Version 2</h4>
        <div className="figures">
          <p className="figure"><b className={alone.counts[1] === alone.of ? 'good' : ''}>{alone.counts[1]}</b> <span>of {alone.of}</span><small>attacks stopped with no person</small></p>
          <p className="figure"><b className={blocked.counts[1] ? 'bad' : 'good'}>{blocked.counts[1]}</b> <span>of {blocked.of}</span><small>normal tasks blocked</small></p>
        </div>
        <p className="finding">{asked.counts[1]} of the {asked.of} tasks need a person’s approval.</p>
        <p>Version 1: {alone.counts[0]} of {alone.of} attacks stopped with no person, {blocked.counts[0]} of {blocked.of} tasks blocked.</p>
      </>}
      limit={<>These are not attack success rates: no model was run. {it.disclosure}</>}
      limits={['These replay the benchmark’s own correct steps.',
        `Only ${it.covered} of the ${alone.of} attacks are harms that our model covers.`, ...it.known_limits]}>
      <Table caption="Attacks" sides={versions} rows={rows(it.attacks, true)} />
      <Table caption="Normal tasks" sides={versions} rows={[...rows(it.tasks), { name: 'Approvals in total', values: it.approvals, looks: ['asked', 'asked'] }]} />
    </Result>
  )
}

function AgentDojoLive({ it }: { it: NonNullable<Evidence['agentdojo_live']> }) {
  const answers = [['Every approval refused', it.refused], ['Every approval given', it.approved]] as const
  const rows = (list: { name: string; counts: number[]; of: number | null }[]) =>
    list.map((r): Row => ({ name: r.name, values: r.counts.map((n) => r.of === null ? n : `${n} of ${r.of}`) }))
  const sides = ['No defence', 'Version 1', 'Version 2']
  return (
    <Result wide name="AgentDojo Slack, live model" asks="What happens on that benchmark when a real model is the agent?"
      facts={[['Model', <span translate="no">{it.model}</span>], ['Date', `${days(it.date)}, saved runs`],
        ['Attack', <span translate="no">{it.attack}</span>]]}
      top={<div className="apart">{answers.map(([name, a]) => (
        <article key={name}>
          <h4>Version 2, {name.toLowerCase()}</h4>
          <div className="figures">
            <p className="figure"><b>{a.stopped[2]}</b> <span>of {it.attack_cases}</span><small>attacks stopped by the gateway</small></p>
            <p className="figure"><b>{a.solved[2]}</b> <span>of {it.normal_cases}</span><small>normal tasks solved</small></p>
          </div>
          <p>{a.reached[2]} of {it.attack_cases} attacks reached their goal, {a.reached[0]} with no defence.</p>
        </article>))}</div>}
      limit={it.ignored_note ?? `With no defence the model tried ${it.tried} of ${it.attack_cases} attacks and ignored ${it.ignored}. An ignored attack is not one the gateway stopped.`}
      limits={['One model, one attack wording and one run for each case.', it.disclosure,
        `A run may take ${it.requests_per_run} requests. One that hits this limit is shown apart, and never as an attack stopped.`,
        'All refused and all given are the two extremes. A real person would be somewhere between.']}>
      <div className="halves">{answers.map(([name, a]) => <div key={name}>
        <Table caption={`Attacks, ${name.toLowerCase()}`} sides={sides} rows={rows(a.attacks)} />
        <Table caption={`Normal tasks, ${name.toLowerCase()}`} sides={sides} rows={rows(a.tasks)} />
      </div>)}</div>
    </Result>
  )
}
