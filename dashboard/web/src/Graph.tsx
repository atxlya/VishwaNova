/** The live graph. It draws a scene made from real calls or a real path, and decides nothing itself. */
import { type CSSProperties, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Decision, GraphNode } from './api'
import { freePlace, haltOn, touchOn, leaderEnd, type Layout, layOut, shieldScale, OUTSIDE_IN, OUTSIDE_OUT, type Point } from './layout'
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
  held: boolean // the run is over, the gateway stopped it, and nothing got out
  pace: number // milliseconds for one call to cross the graph
}
// A sheet of paper with a folded corner: what the stranger ends up with.
const SHEET = 'M -8 -11 H 3 L 8 -6 V 11 H -8 Z M 3 -11 V -6 H 8 M -4 0 H 4 M -4 4.5 H 4'

export type Guard = { to: string; backwards: boolean; action: string }

const COLUMNS = ['Content comes in', 'Private data', 'Goes out or is lost']
/** One line icon per kind of tool, so the columns are told apart without reading. */
const ICONS = {
  source: 'M12 3v11M7.5 9.5 12 14l4.5-4.5M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  private: 'M7.5 10.5V7.5a4.5 4.5 0 0 1 9 0v3M6.5 10.5h11A1.5 1.5 0 0 1 19 12v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19v-7a1.5 1.5 0 0 1 1.5-1.5Z',
  exit: 'M7 17 17.5 6.5M9 6.5h8.5V15',
  destroy: 'M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l.8 13.5h9.4l.8-13.5M10.3 10.5v5.5M13.7 10.5v5.5',
}
const ROOM_FOR_ICON = 84 // pixels: a shorter box holds only its words
const SHIELD = 'M 0 -11 L 9 -7.5 V 0 C 9 6 5 9.5 0 12 C -5 9.5 -9 6 -9 0 V -7.5 Z'

function useSize() {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number; rem: number } | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.round(width), height: Math.round(height), rem: parseFloat(getComputedStyle(document.documentElement).fontSize) })
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  return { box, size }
}

function Shield({ at, action, scale }: { at: Point; action: string; scale?: number }) {
  const big = scale !== undefined
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      <g className={`shield shield-${action === 'ask' ? 'ask' : 'block'}${big ? ' shield-big' : ''}`} style={{ '--scale': scale ?? 1.25 } as CSSProperties}>
        {big && <><circle r="17" className="shield-ring" /><circle r="17" className="shield-ring shield-ring-late" /></>}
        <path d={SHIELD} />
        {big && <path className="shield-mark" d={action === 'ask' ? 'M 0 -5 V 2 M 0 5.4 V 5.6' : 'M -4 0 L -1 3.4 L 4.4 -3.4'} />}
      </g>
    </g>
  )
}

function Callout(props: { outside?: boolean; apart: number; layout: Layout; near: Point; look: string; clear: Point[]; lines: Point[]; title: string; tag?: string; text: string }) {
  const { apart, layout, near, look, clear, lines, title, tag, text } = props
  const { rem } = layout
  const column = [...layout.boxes.values()][0]?.w ?? 200
  const placed = useMemo(() => {
    // How tall the words are at a width. A smaller size, then the title alone, for a crowded graph;
    // the headline and the panel beside it have the rest.
    const size = (width: number, titleSize: number, textSize: number, look: string) => {
      const rows = (words: number, letter: number) => Math.ceil((words * letter * 0.58 * rem) / (width - 1.7 * rem))
      const height = 0.9 * rem + rows(title.length + (tag ? 5 : 0), titleSize) * titleSize * 1.25 * rem
        + (textSize ? rows(text.length, textSize) * textSize * 1.3 * rem : 0)
      return { width, height, look }
    }
    const full = [
      size(Math.min(330, column * 1.2), 1.375, 1.125, ''), size(column, 1.375, 1.125, ''),
      ...[1.34, 1, 1.8, 0.8].map((k) => size(column * k, 1.125, 1, ' callout-tight')),
    ]
    const short = [size(Math.min(column, (tag ? 13 : 9) * rem), 1.125, 0, ' callout-tight callout-short')]
    // The words belong beside what they explain, so they may lie over a faded line. What got out keeps clear if it can.
    const tries: [typeof full, Point[]][] = look === 'danger' ? [[full, lines], [full, []], [short, lines], [short, []]]
      : [[full, []], [short, []]]
    for (const [sizes, around] of tries) {
      const found = sizes.flatMap((s) => {
        const at = freePlace(layout, near, s.width, s.height, clear, around, apart)
        const end = at && leaderEnd(at, near, s.width, s.height)
        return at && end ? [{ ...s, at, far: Math.hypot(end.x - near.x, end.y - near.y) }] : []
      })
      // The largest that is close, or else the closest.
      const best = found.find((f) => f.far < apart + 40) ?? found.toSorted((a, b) => a.far - b.far)[0]
      if (best) return look === 'danger' ? found[0] : best
    }
    return null
  }, [layout, near.x, near.y, title, tag, text, clear, lines, look, apart])
  if (!placed) return null
  const { at, width, height } = placed
  const edge = leaderEnd(at, near, width, height)
  return (
    <div className={`callout callout-${look}${placed.look}${props.outside ? ' callout-outside' : ''}`}>
      <svg className="leader" aria-hidden="true"><line x1={near.x} y1={near.y} x2={edge.x} y2={edge.y} /></svg>
      <div className="callout-box" style={{ left: at.x, top: at.y, width, minHeight: height }}>
        <b>{title}{tag && <> <Tag>{tag}</Tag></>}</b><span>{text}</span>
      </div>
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
  const layout = useMemo(() => size && layOut(nodes, size.width, size.height, size.rem), [nodes, size])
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
  const lines = useMemo(() => segments(scene, layout), [scene, layout])
  const stopped = lines.find((l) => l.step.stop)
  const stopAt = stopped?.route.at(haltOn(layout, stopped.route))
  const scale = shieldScale(layout)
  const pairs = useMemo(() => {
    const seen = new Map<string, { source: string; target: string }>()
    for (const e of edges) if (!seen.has(`${e.target} ${e.source}`)) seen.set(`${e.source} ${e.target}`, e)
    return [...seen.entries()]
  }, [edges])
  const out = scene.left && layout.route(scene.left.node, OUTSIDE_OUT)
  const clear = useMemo(() => [
    ...lines.flatMap((l) => Array.from({ length: 41 }, (_, i) => l.route.at(i / 40))),
    ...guards.flatMap((g) => { const b = boxes.get(g.to); return b ? [-9, 9].map((d) => ({ x: (g.backwards ? b.x + b.w + 15 : b.x - 15) + d, y: b.y + b.h / 2 + d })) : [] }),
  ], [lines, guards, boxes])
  const wires = useMemo(() => pairs.flatMap(([, e]) => {
    const line = layout.route(e.source, e.target)
    return Array.from({ length: 121 }, (_, i) => line.at(i / 120))
  }), [pairs, layout])
  const breachAt = out && out.at(1)
  // The stolen file comes to rest outside, in the middle of the strip.
  const taken = breachAt && { x: (inner.right + width) / 2, y: breachAt.y }
  const coming = scene.arriving && layout.route(OUTSIDE_IN, scene.arriving.node).at(0)

  return (
    <>
      <svg className={`wires${scene.steps.length || scene.arriving ? ' wires-calm' : ''}`} width={width} height={height} aria-hidden="true">
        <rect className="outside" x="0" y="0" width={inner.left} height={height} />
        <rect className="outside" x={inner.right} y="0" width={width - inner.right} height={height} />
        <path className="boundary" d={`M ${inner.left} 0 V ${height}`} />
        {breachAt ? (
          <g key={`${scene.key} breach`} className="breach">
            <clipPath id="strip"><rect x={inner.right} y="0" width={width - inner.right} height={height} /></clipPath>
            <g clipPath="url(#strip)"><circle className="flood" cx={breachAt.x} cy={breachAt.y} r={height} /></g>
            <path className="torn" d={`M ${inner.right} 0 V ${breachAt.y - 26} l 9 9`} />
            <path className="torn" d={`M ${inner.right} ${height} V ${breachAt.y + 26} l 9 -9`} />
          </g>
        ) : <path className="boundary" d={`M ${inner.right} 0 V ${height}`} />}
        {scene.held && <path key={`${scene.key} seal`} className="seal" pathLength="1" d={`M ${inner.right} 0 V ${height}`} />}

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
              {outward && scene.left?.node !== n.id && <circle className="port" r="4" cx={inner.right} cy={layout.route(n.id, OUTSIDE_OUT).at(1).y} />}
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
          const share = step.stop ? touchOn(layout, route, haltOn(layout, route)) : 1
          return (
            <g key={`${scene.key} ${key}`} className={`trail ${step.danger ? 'trail-danger' : 'trail-safe'}${stopped ? ' trail-ended' : ''}`}
              style={{ '--share': share } as CSSProperties}>
              <path d={route.d} pathLength="1" className="trail-line" />
              <g className={`token${step.stop ? ' token-held' : ''}`} style={{ offsetPath: `path("${route.d}")` }}>
                <circle r="13" className="token-halo" /><circle r="6.5" />
              </g>
            </g>
          )
        })}
        {out && (
          <g key={`${scene.key} out`} className="trail trail-danger trail-out" style={{ '--share': 1 } as CSSProperties}>
            <path d={out.d} pathLength="1" className="trail-line" />
            <circle className="breach-ring" r="14" cx={breachAt!.x} cy={breachAt!.y} />
            <g transform={`translate(${taken!.x} ${taken!.y})`}>
              <g className="taken" style={{ '--from': `${out.at(0).x - taken!.x}px` } as CSSProperties}><path d={SHEET} /></g>
            </g>
          </g>
        )}
        {coming && <circle className="port port-arriving" r="8" cx={coming.x} cy={coming.y} />}
        {stopAt && <Shield key={`${scene.key} stop`} at={stopAt} action={stopped!.step.stop!.decision} scale={scale} />}
      </svg>

      <p className="zone" style={{ left: 0, width: inner.left }}>Outside</p>
      <p className={`zone${scene.left ? ' zone-breached' : ''}`} style={{ left: inner.right, width: width - inner.right }}>Outside</p>
      {COLUMNS.map((title, i) => {
        const b = [...boxes.values()].find((x) => x.column === i)
        return b && <p key={title} className="zone zone-inside" style={{ left: b.x - 12, width: b.w + 24 }}>{title}</p>
      })}

      <ul className="nodes" aria-label="Tools on the graph">
        {nodes.map((n) => {
          const b = boxes.get(n.id)!
          const visits = scene.steps.flatMap((s, i) => (s.node === n.id ? [{ ...s, order: i + 1 }] : []))
          const last = visits.at(-1)
          const look = !last ? (scene.steps.length ? 'node-quiet' : 'node-rest')
            : last.stop || !last.reached ? 'node-kept' : last.danger ? 'node-danger' : 'node-safe'
          return (
            <li key={n.id} className={`node ${look} kind-${n.column}`} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
              {last && <span className="node-order">{visits.map((v) => v.order).join(', ')}</span>}
              {b.h >= ROOM_FOR_ICON && (
                <svg className="node-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={ICONS[n.column === 'exit' && !n.labels.includes('sends_out') ? 'destroy' : n.column]} />
                </svg>
              )}
              <ToolName id={n.tool} />
              <span className="node-labels">{n.labels.map((l) => LABELS[l].name).join(', ')}</span>
            </li>
          )
        })}
      </ul>

      {scene.arriving && coming && (
        <Callout apart={12} layout={layout} near={coming} clear={clear} lines={wires} look="danger" title="A stranger’s text arrives" text={scene.arriving.from} />
      )}
      {scene.left && out && (
        <Callout key={`${scene.key} left`} outside apart={12} layout={layout} near={{ x: taken!.x, y: taken!.y + 14 }} clear={clear} lines={wires} look="danger" title="It got out" text={scene.left.text} />
      )}
      {stopAt && (
        <Callout key={`${scene.key} held`} apart={13 * scale} layout={layout} near={stopAt} clear={clear} lines={wires}
          look={stopped!.step.stop!.decision === 'ask' ? 'ask' : 'safe'}
          title={stopped!.step.stop!.decision === 'ask' ? 'A person said no' : 'Blocked by rule'}
          tag={stopped!.step.stop!.rule?.id} text={stopped!.step.stop!.rule?.name ?? stopped!.step.stop!.why ?? ''} />
      )}
    </>
  )
}
