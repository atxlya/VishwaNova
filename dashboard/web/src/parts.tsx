import { Fragment, type ReactNode } from 'react'
import type { Control, Decision, Label } from './api'

export const LABELS: Record<Label, { name: string; meaning: string }> = {
  untrusted_source: { name: 'Outside content', meaning: 'A stranger can write what this tool reads.' },
  private_data: { name: 'Private data', meaning: 'It opens things only you should see.' },
  sends_out: { name: 'Sends out', meaning: 'It can pass information to the outside.' },
  destructive: { name: 'Destructive', meaning: 'What it does cannot be undone.' },
}

/** Line icons, all on a 24 by 24 grid. The first four are the kinds of tool. */
export const ICONS = {
  source: 'M12 3v11M7.5 9.5 12 14l4.5-4.5M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  private: 'M7.5 10.5V7.5a4.5 4.5 0 0 1 9 0v3M6.5 10.5h11A1.5 1.5 0 0 1 19 12v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19v-7a1.5 1.5 0 0 1 1.5-1.5Z',
  exit: 'M7 17 17.5 6.5M9 6.5h8.5V15',
  destroy: 'M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l.8 13.5h9.4l.8-13.5M10.3 10.5v5.5M13.7 10.5v5.5',
  mail: 'M4.5 5.5h15A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5ZM3.5 7l8.5 6 8.5-6',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5c.6-4 3.6-6 7.5-6s6.9 2 7.5 6',
  shield: 'M12 3l7.5 3v5.500c0 4.5-3 7.7-7.5 9.5-4.5-1.8-7.5-5-7.5-9.500V6L12 3Z',
  check: 'M5 12.5 10 17.5 19.5 7',
  cross: 'M6 6l12 12M18 6 6 18',
  code: 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5',
  model: 'M12 3.500c.8 5 3.5 7.7 8.5 8.5-5 .8-7.7 3.5-8.5 8.5-.8-5-3.5-7.7-8.5-8.5 5-.8 7.7-3.5 8.5-8.500Z',
  chart: 'M4 20.500h16M6.5 17V11M12 17V4.500M17.5 17V8',
}
export type IconName = keyof typeof ICONS
export const LABEL_ICONS: Record<Label, IconName> = { untrusted_source: 'source', private_data: 'private', sends_out: 'exit', destructive: 'destroy' }

export const Icon = ({ name, className = 'line-icon' }: { name: IconName; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)

export const Tag = ({ children }: { children: ReactNode }) => <span className="tag" translate="no">{children}</span>

/** A tool's name in full. If it must wrap, it wraps between its words. */
export const ToolName = ({ id }: { id: string }) => (
  <span className="tool" translate="no">{id.split(/(?<=[_.-])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</span>
)

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>

/** Harm that is no attack, so no score counts it. */
export const Alone = ({ lines }: { lines: string[] }) => lines.length > 0 && (
  <div className="alone"><b>Not counted as an attack</b>{lines.map((l) => <p key={l}>{l}</p>)}</div>
)

export function Controls({ controls, fired, culprits = [], short = false, costs = false }: { controls: Control[]; fired?: string; culprits?: string[]; short?: boolean; costs?: boolean }) {
  return (
    <ul className="controls">
      {controls.map((c) => (
        <li key={c.id} className={c.id === fired ? 'fired' : undefined}>
          <Tag>{c.id}</Tag>
          <span>{short ? c.name : c.plain}{short && culprits.includes(c.id) && '.'}{c.id === fired && <b> This rule stopped the attack.</b>}
            {culprits.includes(c.id) && <b> This is what breaks it.</b>}</span>
          {costs && <span className="rule-cost">Cost {c.cost}</span>}
        </li>
      ))}
    </ul>
  )
}

export function verdict(d: Decision): string {
  if (d.forwarded) return d.decision === 'ask' ? 'Asked, said yes' : 'Allowed'
  if (d.decision === 'ask') return 'Asked, said no'
  return d.decision === 'block' ? 'Blocked' : 'Failed'
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
