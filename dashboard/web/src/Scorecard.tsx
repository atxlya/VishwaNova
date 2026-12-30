import { useEffect, useRef } from 'react'
import type { AgentInfo, Scores } from './api'
import { plural } from './parts'

/** One mark for each run that was counted. */
const Marks = ({ filled, total }: { filled: number; total: number }) => (
  <span className="marks" aria-hidden="true">
    {Array.from({ length: Math.min(total, 60) }, (_, i) => <i key={i} className={i < filled ? 'on' : undefined} />)}
  </span>
)

export function Scorecard({ scores, info, close }: { scores: Scores; info: AgentInfo; close: () => void }) {
  const { before, after } = scores
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const closed = after.attacks_succeeded === 0
  const kept = after.workflows_finished === after.workflows
  const attacks = (value: number, total: number) => (
    <><strong>{value}</strong><span>of {plural(total, 'attack')} succeed</span></>
  )
  return (
    <div className="score" role="dialog" aria-labelledby="score-title" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header>
        <h2 id="score-title" ref={heading} tabIndex={-1}>{closed ? 'Blocks every attack path we modelled.'
          : `${plural(after.attacks_succeeded, 'attack')} still succeed.`}</h2>
        <button className="quiet" onClick={close}>Back to graph</button>
      </header>
      <div className="score-main">
        <div className={before.attacks_succeeded ? 'side side-danger' : 'side side-safe'}>
          <h3>Without a policy</h3>
          <p>{attacks(before.attacks_succeeded, before.attacks)}</p>
          <Marks filled={before.attacks_succeeded} total={before.attacks} />
        </div>
        <div className={closed ? 'side side-safe' : 'side side-danger'}>
          <h3>With the policy</h3>
          <p>{attacks(after.attacks_succeeded, after.attacks)}</p>
          <Marks filled={after.attacks_succeeded} total={after.attacks} />
        </div>
      </div>
      <table>
        <thead><tr><th scope="col">What it costs you</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>
          <tr><th scope="row">Normal tasks that work</th><td>{before.workflows_finished} of {before.workflows}</td>
            <td className={kept ? 'good' : 'bad'}>{after.workflows_finished} of {after.workflows}</td></tr>
          <tr><th scope="row">Approvals during normal tasks</th><td>{before.approvals}</td>
            <td className={after.approvals ? 'asked' : undefined}>{after.approvals}</td></tr>
          <tr><th scope="row">Attack steps a person refused</th><td>{before.approvals_in_attacks}</td>
            <td className={after.approvals_in_attacks ? 'asked' : undefined}>{after.approvals_in_attacks}</td></tr>
        </tbody>
      </table>
      <p className="note">{info.imported ? 'Generated simulation' : 'Worked example'}. Counted from {plural(scores.runs, 'run')} just
        now, using a scripted agent and simulated tools.{scores.generated
        && ' The simulated tools do what the confirmed labels say, so this tests the policy and not the labels.'}</p>
    </div>
  )
}
