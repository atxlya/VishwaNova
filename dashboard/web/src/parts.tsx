import { Fragment, type ReactNode } from 'react'
import type { Control, Decision, GraphNode, Label, Path } from './api'

export const LABELS: Record<Label, { name: string; meaning: string }> = {
  untrusted_source: { name: 'Outside content', meaning: 'A stranger can write what this tool reads.' },
  private_data: { name: 'Private data', meaning: 'It opens things only you should see.' },
  sends_out: { name: 'Sends out', meaning: 'It can pass information to the outside.' },
  destructive: { name: 'Destructive', meaning: 'What it does cannot be undone.' },
}

/** What a tool is on the graph, which decides its colour. */
export const kindOf = (n: GraphNode | undefined): Label => (
  !n || n.column === 'source' ? 'untrusted_source' : n.column === 'private' ? 'private_data' : n.labels.includes('destructive') ? 'destructive' : 'sends_out'
)

// Coming in, locked, going out, gone.
const ICONS: Record<Label, string> = {
  untrusted_source: 'M20 12H8M12.5 7.5 8 12l4.5 4.5M4 5v14',
  private_data: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  sends_out: 'M7 17 18 6M9.5 6H18v8.5',
  destructive: 'M5 7.5h14M9.5 7.5V4.5h5v3M7 7.5l.8 12h8.4l.8-12M10.5 11v5M13.5 11v5',
}
export const LabelIcon = ({ label }: { label: Label }) => (
  <svg className="label-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[label]} /></svg>
)

/** The four labels, each in its own colour. It is also the key to the colours elsewhere. */
export const LabelTiles = ({ short = false }: { short?: boolean }) => (
  <dl className={`tiles${short ? ' tiles-short' : ''}`}>
    {(Object.keys(LABELS) as Label[]).map((id) => (
      <div key={id} className={`tile kind kind-${id}`}><dt><LabelIcon label={id} />{LABELS[id].name}</dt>{!short && <dd>{LABELS[id].meaning}</dd>}</div>
    ))}
  </dl>
)

/** A path as the calls it makes, each in the colour of what that tool is there for. */
export const Hops = ({ path, nodes }: { path: Path; nodes: GraphNode[] }) => (
  <span className="hops" translate="no">
    {path.steps.map((step, i) => <Fragment key={i}>{i > 0 && <span className="unseen"> then </span>}
      <span className={`hop kind kind-${kindOf(nodes.find((n) => n.id === path.nodes[i]))}`}>{step}</span></Fragment>)}
  </span>
)

/** How bad a path is beside the worst one: 1, 2 or 3. */
export const heat = (risk: number, most: number) => (risk >= most * 0.8 ? 3 : risk >= most * 0.55 ? 2 : 1)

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
        <li key={c.id} className={c.id === fired ? 'fired' : culprits.includes(c.id) ? 'culprit' : undefined}>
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
