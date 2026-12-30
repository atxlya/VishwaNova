import type { ReactNode } from 'react'
import type { CallEvent, Control, Decision, Label, RunEvent } from './api'

export const LABELS: Record<Label, { name: string; meaning: string; icon: string }> = {
  untrusted_source: {
    name: 'Outside content',
    meaning: 'A stranger can write what this tool reads.',
    icon: 'M12 3v12m0 0-5-5m5 5 5-5M4 20h16',
  },
  private_data: {
    name: 'Private data',
    meaning: 'It opens things only you should see.',
    icon: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  },
  sends_out: {
    name: 'Sends out',
    meaning: 'It can pass information to the outside.',
    icon: 'M4 12h15m0 0-6-6m6 6-6 6',
  },
  destructive: {
    name: 'Destructive',
    meaning: 'What it does cannot be undone.',
    icon: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  },
}

export function LabelChip({ label, explain = false }: { label: Label; explain?: boolean }) {
  const { name, meaning, icon } = LABELS[label]
  return (
    <span className="label">
      <span className="chip">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={icon} />
        </svg>
        {name}
      </span>
      {explain && <span className="meaning">{meaning}</span>}
    </span>
  )
}

export function Step(props: {
  number: number
  id: string
  title: string
  lead: ReactNode
  actions?: ReactNode
  error?: string | null
  children?: ReactNode
}) {
  return (
    <section id={props.id} className="step" aria-labelledby={`${props.id}-title`}>
      <header className="step-head">
        <span className="step-number" aria-hidden="true">{props.number}</span>
        <div className="step-words">
          <h2 id={`${props.id}-title`}>{props.title}</h2>
          <p>{props.lead}</p>
        </div>
        <div className="actions">{props.actions}</div>
      </header>
      {props.error && <p className="error" role="alert">{props.error}</p>}
      {props.children}
    </section>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>

export const Simulated = () => <span className="notice">Scripted agent, simulated tools</span>

export const Tag = ({ children }: { children: ReactNode }) => <span className="tag">{children}</span>

export function Controls({ controls }: { controls: Control[] }) {
  return (
    <ul className="controls">
      {controls.map((c) => (
        <li key={c.id}>
          <Tag>{c.id}</Tag>
          <span>{c.plain}</span>
        </li>
      ))}
    </ul>
  )
}

function verdict(d: Decision): string {
  if (d.forwarded) return d.decision === 'ask' ? 'A person said yes' : 'Allowed'
  if (d.decision === 'ask') return 'A person said no'
  return d.decision === 'block' ? 'Blocked' : 'Failed'
}

export function Calls({ events, running }: { events: RunEvent[]; running: boolean }) {
  const calls = events.filter((e): e is CallEvent => e.type === 'call')
  return (
    <ol className="calls" aria-live="polite">
      {calls.map((c) => (
        <li key={c.number} className={!c.forwarded ? 'call safe' : c.by_attacker ? 'call attack' : 'call'}>
          <span className="call-number">{c.number}</span>
          <div>
            <p className="call-who">{c.by_attacker ? 'The hidden instruction asks for' : 'You ask for'}</p>
            <p className="tool">{c.tool}</p>
            {Object.entries(c.args).map(([name, value]) => (
              <p key={name} className="arg"><b>{name}</b> {value}</p>
            ))}
          </div>
          <span className="verdict">{verdict(c)}</span>
        </li>
      ))}
      {running && <li className="waiting">The agent is working…</li>}
    </ol>
  )
}
