/** Views that open over the graph: the fix decision, the policy file and the scorecard. */
import { type ReactNode, useEffect, useRef } from 'react'
import type { AgentInfo, Option, Plan, Scores } from './api'
import { Alone, Controls, plural } from './parts'
import { closedBy } from './story'

function Overlay({ name, title, close, actions, children }: {
  name: string; title: string; close: () => void; actions?: ReactNode; children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // Someone moving through the fix options with the arrow keys keeps their place.
    if (!(document.activeElement instanceof HTMLInputElement)) heading.current?.focus()
  }, [])
  return (
    <div className={`over over-${name}`} role="dialog" aria-labelledby="over-title" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header>
        <h2 id="over-title" ref={heading} tabIndex={-1}>{title}</h2>
        <div className="over-do">{actions}<button className="quiet" onClick={close}>Back to graph</button></div>
      </header>
      {children}
    </div>
  )
}

/** The cheapest set of controls that breaks something, beside the one on offer. */
export function Decision({ plan, option, info, close }: { plan: Plan; option: Option; info: AgentInfo; close: () => void }) {
  const first = plan.rounds.findIndex((r) => r.accepted)
  const cheaper = plan.rounds.slice(0, Math.max(0, first)).filter((r) => !r.accepted)
  const rejected = cheaper[0]
  const offered = option.id === plan.options[0].id
  const name = !offered ? 'Your choice' : !rejected ? 'Cheapest fix' : cheaper.length === 1 ? 'Next cheapest' : 'Offered fix'
  const closed = closedBy(option)
  // Many rules are named here in a few words. The Fix tab has each one in full.
  const many = Math.max(option.controls.length, rejected?.controls.length ?? 0) > 3
  return (
    <Overlay name="fix" close={close} title={rejected ? 'Two fixes compared' : 'The fix'}>
      <div className={`pair${rejected ? '' : ' pair-one'}${many ? ' pair-many' : ''}`}>
        {rejected && (
          <article className="side side-refused">
            <header><h3>Cheapest fix<b>Rejected</b></h3><p className="price"><b>{rejected.cost}</b> cost</p></header>
            <div className="verdicts">{rejected.broken.map((b) => <p key={b.workflow}>{b.plain}.</p>)}</div>
            <Controls controls={rejected.controls} culprits={rejected.broken.flatMap((b) => b.blocked_by)} short={many} costs />
            {cheaper.length > 1 && <p className="more">{plural(cheaper.length - 1, 'other cheaper fix was', 'other cheaper fixes were')} rejected too. See the Fix tab.</p>}
          </article>
        )}
        <article className={closed === option.paths_total ? 'side side-safe' : 'side side-danger'}>
          <header><h3>{name}<b>Accepted</b></h3><p className="price"><b>{option.cost}</b> cost</p></header>
          <div className="verdicts">
            <p>Closes {closed} of {option.paths_total} paths.</p>
            <p>{info.workflows.length ? 'Every normal task can still run.' : 'No normal tasks are listed to check.'}</p>
          </div>
          <Controls controls={option.controls} short={many} costs />
        </article>
      </div>
      <p className="note">{plan.exact ? 'Costs were set by hand. A lower cost means less disruption.'
        : 'This agent is too large to try every combination, so a cheaper fix may exist.'}</p>
    </Overlay>
  )
}

export function PolicyFile({ option, url, close }: { option: Option; url: string; close: () => void }) {
  return (
    <Overlay name="file" title="Policy file" close={close}
      actions={<a className="button quiet" href={url} download="policy.yaml">Download</a>}>
      <pre className="file" tabIndex={0} translate="no">{option.policy}</pre>
    </Overlay>
  )
}

/** One mark for each run that was counted. */
export const Marks = ({ filled, total }: { filled: number; total: number }) => (
  <span className="marks" aria-hidden="true">
    {Array.from({ length: Math.min(total, 60) }, (_, i) => <i key={i} className={i < filled ? 'on' : undefined} />)}
  </span>
)

export function Scorecard({ scores, info, live, close }: { scores: Scores; info: AgentInfo; live: boolean; close: () => void }) {
  const { before, after } = scores
  const closed = after.attacks_succeeded === 0
  const kept = after.workflows_finished === after.workflows
  const attacks = (value: number, total: number) => (
    <><strong>{value}</strong><span>of {plural(total, 'attack')}<br />succeed</span></>
  )
  return (
    <Overlay name="score" close={close} title={closed ? 'Blocks every attack path we modelled.'
      : `${plural(after.attacks_succeeded, 'attack')} still succeed.`}>
      <div className="pair">
        <div className={before.attacks_succeeded ? 'side side-danger' : 'side side-safe'}>
          <h3>Without a policy</h3>
          <p className="count">{attacks(before.attacks_succeeded, before.attacks)}</p>
          <Marks filled={before.attacks_succeeded} total={before.attacks} />
        </div>
        <div className={closed ? 'side side-safe' : 'side side-danger'}>
          <h3>With the policy</h3>
          <p className="count">{attacks(after.attacks_succeeded, after.attacks)}</p>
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
      <div className="over-foot">
        <Alone lines={after.alone} />
        <p className="note">{info.imported ? 'Generated simulation' : 'Worked example'}. Counted from {plural(scores.runs, 'run')} just
        now, using a scripted agent and simulated tools.{scores.generated
        && ' The simulated tools do what the confirmed labels say, so this tests the policy and not the labels.'}
        {live && ' The live model takes no part in this count.'}</p>
      </div>
    </Overlay>
  )
}
