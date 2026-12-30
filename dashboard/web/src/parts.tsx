import { Fragment, type ReactNode } from 'react'
import type { Control, Decision, Label } from './api'

export const LABELS: Record<Label, { name: string; meaning: string }> = {
  untrusted_source: { name: 'Outside content', meaning: 'A stranger can write what this tool reads.' },
  private_data: { name: 'Private data', meaning: 'It opens things only you should see.' },
  sends_out: { name: 'Sends out', meaning: 'It can pass information to the outside.' },
  destructive: { name: 'Destructive', meaning: 'What it does cannot be undone.' },
}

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
