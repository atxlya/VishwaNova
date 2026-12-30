/** The live graph. It draws a scene made from real calls or a real path, and decides nothing itself. */
import { type CSSProperties, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { Decision, GraphNode } from './api'
import { freePlace, haltOn, leaderEnd, type Layout, layOut, OUTSIDE_IN, OUTSIDE_OUT, type Point } from './layout'
import { LABELS, Tag, ToolName } from './parts'

export type SceneStep = {
  key: string
  node: string
  danger: boolean // it carries what a stranger wrote
  stop: Decision | null // the gateway did not let it through
  reached: boolean
}
export type Scene = {
  key: string
  steps: SceneStep[]
  arriving: { node: string; from: string } | null // hostile content that the agent has not read yet
  left: { node: string; text: string } | null // what got out at the end
  pace: number // milliseconds for one call to cross the graph
}
export type Guard = { to: string; backwards: boolean; action: string }

const COLUMNS = ['Content comes in', 'Private data', 'Goes out or is lost']
const SHIELD = 'M 0 -11 L 9 -7.5 V 0 C 9 6 5 9.5 0 12 C -5 9.5 -9 6 -9 0 V -7.5 Z'

function useSize() {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.round(width), height: Math.round(height) })
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  return { box, size }
}

function Shield({ at, action, big = false }: { at: Point; action: string; big?: boolean }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      <g className={`shield shield-${action === 'ask' ? 'ask' : 'block'}${big ? ' shield-big' : ''}`}>
        {big && <circle r="24" className="shield-ring" />}
        <path d={SHIELD} />
      </g>
    </g>
  )
}

function Callout(props: { layout: Layout; near: Point; look: string; width: number; height: number; clear: Point[]; children: ReactNode }) {
  const { layout, near, look, clear } = props
  // A crowded graph gets a tighter box, then only the title; the headline and the panel have the rest.
  const sizes = [
    { width: props.width, height: props.height, margin: 14, look: '' },
    { width: props.width, height: 60, margin: 8, look: ' callout-tight' },
    { width: 190, height: 36, margin: 8, look: ' callout-tight callout-short' },
  ]
  const placed = sizes.map((s) => ({ ...s, at: freePlace(layout, near, s.width, s.height, clear, s.margin) })).find((s) => s.at.fits)
  if (!placed) return null
  const { at, width, height } = placed
  const edge = leaderEnd(at, near, width, height)
  return (
    <div className={`callout callout-${look}${placed.look}`}>
      <svg className="leader" aria-hidden="true"><line x1={near.x} y1={near.y} x2={edge.x} y2={edge.y} /></svg>
      <div className="callout-box" style={{ left: at.x, top: at.y, width, minHeight: height }}>{props.children}</div>
    </div>
  )
}

/** Each call as a line from where the agent was to where it went. */
function segments(scene: Scene, layout: Layout) {
  let before: string | null = null
  return scene.steps.filter((s) => s.reached).flatMap((step) => {
    const comesIn = step.danger && layout.boxes.get(step.node)?.column === 0
    const lines = [
      ...(before && before !== step.node ? [{ from: before, to: step.node }] : []),
      ...(comesIn ? [{ from: OUTSIDE_IN, to: step.node }] : []),
    ].map((line) => ({ ...line, step, key: `${step.key} ${line.from}`, route: layout.route(line.from, line.to) }))
    if (!step.stop) before = step.node
    return lines
  })
}

export function Graph({ nodes, edges, guards, scene }: {
  nodes: GraphNode[]
  edges: { source: string; target: string }[]
  guards: Guard[]
  scene: Scene
}) {
  const { box, size } = useSize()
  const layout = useMemo(() => size && layOut(nodes, size.width, size.height), [nodes, size])
  return (
    <div className="graph" ref={box} style={{ '--pace': `${scene.pace}ms`, '--name': `${layout?.nameSize}px` } as CSSProperties}>
      {layout && <Drawing layout={layout} nodes={nodes} edges={edges} guards={guards} scene={scene} />}
    </div>
  )
}

function Drawing({ layout, nodes, edges, guards, scene }: {
  layout: Layout; nodes: GraphNode[]; edges: { source: string; target: string }[]; guards: Guard[]; scene: Scene
}) {
  const { width, height, inner, boxes } = layout
  const lines = segments(scene, layout)
  const stopped = lines.find((l) => l.step.stop)
  const stopAt = stopped?.route.at(haltOn(layout, stopped.route))
  const wide = Math.min(300, Math.max(214, width * 0.27))
  const tall = width > 1000 ? 86 : 74
  const pairs = useMemo(() => {
    const seen = new Map<string, { source: string; target: string }>()
    for (const e of edges) if (!seen.has(`${e.target} ${e.source}`)) seen.set(`${e.source} ${e.target}`, e)
    return [...seen.entries()]
  }, [edges])
  const out = scene.left && layout.route(scene.left.node, OUTSIDE_OUT)
  const clear = [...lines.flatMap((l) => Array.from({ length: 13 }, (_, i) => l.route.at(i / 12))),
    ...guards.flatMap((g) => { const b = boxes.get(g.to); return b ? [{ x: b.x - 15, y: b.y + b.h / 2 }] : [] })]
  const coming = scene.arriving && layout.route(OUTSIDE_IN, scene.arriving.node).at(0)

  return (
    <>
      <svg className="wires" width={width} height={height} aria-hidden="true">
        <rect className="outside" x="0" y="0" width={inner.left} height={height} />
        <rect className="outside" x={inner.right} y="0" width={width - inner.right} height={height} />
        <line className="boundary" x1={inner.left} x2={inner.left} y1="0" y2={height} />
        <line className="boundary" x1={inner.right} x2={inner.right} y1="0" y2={height} />

        {pairs.map(([key, e], i) => (
          <path key={key} className="wire" pathLength="1" d={layout.route(e.source, e.target).d}
            style={{ animationDelay: `${i * 25}ms` }} />
        ))}
        {nodes.map((n) => {
          const inward = n.labels.includes('untrusted_source')
          const outward = n.labels.includes('sends_out')
          return (
            <Fragment key={n.id}>
              {inward && <path className="stub" d={layout.route(OUTSIDE_IN, n.id).d} />}
              {outward && <path className="stub" d={layout.route(n.id, OUTSIDE_OUT).d} />}
              {inward && <circle className="port" r="4" cx={inner.left} cy={layout.route(OUTSIDE_IN, n.id).at(0).y} />}
              {outward && <circle className="port" r="4" cx={inner.right} cy={layout.route(n.id, OUTSIDE_OUT).at(1).y} />}
            </Fragment>
          )
        })}

        {guards.map((g) => {
          const b = boxes.get(g.to)
          if (!b || stopped?.to === g.to) return null
          return <Shield key={`${g.to} ${g.backwards}`} action={g.action}
            at={{ x: g.backwards ? b.x + b.w + 15 : b.x - 15, y: b.y + b.h / 2 }} />
        })}

        {lines.map(({ key, step, route }) => {
          const share = step.stop ? haltOn(layout, route) - 34 / route.length : 1
          return (
            <g key={`${scene.key} ${key}`} className={`trail ${step.danger ? 'trail-danger' : 'trail-safe'}`}
              style={{ '--share': share, '--gone': 1 - share } as CSSProperties}>
              <path d={route.d} pathLength="1" className="trail-line" />
              <g className={`token${step.stop ? ' token-held' : ''}`} style={{ offsetPath: `path("${route.d}")` }}>
                <circle r="13" className="token-halo" /><circle r="6.5" />
              </g>
            </g>
          )
        })}
        {out && (
          <g key={`${scene.key} out`} className="trail trail-danger" style={{ '--share': 1 } as CSSProperties}>
            <path d={out.d} pathLength="1" className="trail-line" />
            <g className="token" style={{ offsetPath: `path("${out.d}")` }}><circle r="6.5" /></g>
            <circle className="port port-breach" r="8" cx={out.at(1).x} cy={out.at(1).y} />
          </g>
        )}
        {coming && <circle className="port port-arriving" r="8" cx={coming.x} cy={coming.y} />}
        {stopAt && <Shield key={`${scene.key} stop`} at={stopAt} action={stopped!.step.stop!.decision} big />}
      </svg>

      <p className="zone" style={{ left: 0, width: inner.left }}>Outside</p>
      <p className="zone" style={{ left: inner.right, width: width - inner.right }}>Outside</p>
      {COLUMNS.map((title, i) => {
        const b = [...boxes.values()].find((x) => x.column === i)
        return b && <p key={title} className="zone zone-inside" style={{ left: b.x - 20, width: b.w + 40 }}>{title}</p>
      })}

      <ul className="nodes" aria-label="Tools on the graph">
        {nodes.map((n) => {
          const b = boxes.get(n.id)!
          const visits = scene.steps.flatMap((s, i) => (s.node === n.id ? [{ ...s, order: i + 1 }] : []))
          const last = visits.at(-1)
          const look = !last ? (scene.steps.length ? 'node-quiet' : '')
            : last.stop || !last.reached ? 'node-kept' : last.danger ? 'node-danger' : 'node-safe'
          return (
            <li key={n.id} className={`node ${look}`} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
              {last && <span className="node-order">{visits.map((v) => v.order).join(', ')}</span>}
              <ToolName id={n.tool} />
              <span className="node-labels">{n.labels.map((l) => LABELS[l].name).join(', ')}</span>
            </li>
          )
        })}
      </ul>

      {scene.arriving && coming && (
        <Callout clear={clear} layout={layout} near={coming} look="danger" width={wide} height={62}>
          <b>A stranger’s text is waiting</b><span className="clip">{scene.arriving.from}</span>
        </Callout>
      )}
      {scene.left && out && (
        <Callout key={`${scene.key} left`} clear={clear} layout={layout} near={out.at(1)} look="danger" width={wide} height={tall}>
          <b>It got out</b><span>{scene.left.text}</span>
        </Callout>
      )}
      {stopAt && (
        <Callout key={`${scene.key} held`} clear={clear} layout={layout} near={stopAt} width={wide} height={tall}
          look={stopped!.step.stop!.decision === 'ask' ? 'ask' : 'safe'}>
          <b>{stopped!.step.stop!.decision === 'ask' ? 'A person said no' : 'Blocked by rule'}
            {stopped!.step.stop!.rule && <> <Tag>{stopped!.step.stop!.rule.id}</Tag></>}</b>
          <span>{stopped!.step.stop!.rule?.name ?? stopped!.step.stop!.why}</span>
        </Callout>
      )}
    </>
  )
}
