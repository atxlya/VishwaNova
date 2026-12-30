/** Where everything on the graph goes, in pixels. No drawing here, only geometry. */
import type { GraphNode } from './api'

export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number; column: 0 | 1 | 2 }
/** A line across the graph, with the means to find a point part of the way along it. */
export type Route = { d: string; length: number; at: (fraction: number) => Point }
export type Layout = {
  width: number
  height: number
  inner: { left: number; right: number; top: number } // the edge of the agent
  boxes: Map<string, Box>
  route: (from: string, to: string) => Route
  nameSize: number // so that the longest tool name fits
  rem: number
}

export const OUTSIDE_IN = 'outside in'
export const OUTSIDE_OUT = 'outside out'
const COLUMN = { source: 0, private: 1, exit: 2 } as const
const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value))

type Curve = [Point, Point, Point, Point]
const curve = (a: Point, b: Point): Curve => {
  const bend = Math.max(18, Math.abs(b.x - a.x) * 0.5) * (b.x >= a.x ? 1 : -1)
  return [a, { x: a.x + bend, y: a.y }, { x: b.x - bend, y: b.y }, b]
}

function along([a, b, c, d]: Curve, t: number): Point {
  const u = 1 - t
  const mix = (k: 'x' | 'y') => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]
  return { x: mix('x'), y: mix('y') }
}

function route(curves: Curve[]): Route {
  const show = (p: Point) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`
  const points = curves.flatMap((c, i) => Array.from({ length: 33 }, (_, k) => along(c, k / 32)).slice(i ? 1 : 0))
  const far = [0]
  for (let i = 1; i < points.length; i++) {
    far.push(far[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  }
  const length = far.at(-1)!
  return {
    d: `M ${show(curves[0][0])} ${curves.map(([, b, c, d]) => `C ${show(b)}, ${show(c)}, ${show(d)}`).join(' ')}`,
    length,
    at: (fraction) => {
      const wanted = clamp(0, fraction, 1) * length
      const i = Math.max(1, far.findIndex((f) => f >= wanted))
      const share = (wanted - far[i - 1]) / (far[i] - far[i - 1] || 1)
      const [a, b] = [points[i - 1], points[i]]
      return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share }
    },
  }
}

export function layOut(nodes: GraphNode[], width: number, height: number, rem: number): Layout {
  const strip = clamp(56, width * 0.057, 72)
  const margin = clamp(16, width * 0.018, 24)
  // The attack is usually stopped on its way out, so there the shield needs room, and so does the way up to it.
  const [gapIn, gapOut] = [clamp(62, width * 0.075, 110), clamp(98, width * 0.13, 180)]
  const top = 3.6 * rem
  const columns = ([0, 1, 2] as const).map((c) => nodes.filter((n) => COLUMN[n.column] === c))
  const most = Math.max(1, ...columns.map((c) => c.length))
  const usable = height - top - 14
  const w = Math.max(140, (width - 2 * (strip + margin) - gapIn - gapOut) / 3)
  // Between few tools there is room for a message; between many there is only room to tell them apart.
  const spacing = Math.max(26, usable * 0.07, most <= 3 ? 7.4 * rem : 0)
  const h = clamp(44, (usable - (most - 1) * spacing) / most, height * 0.2)
  const lefts = [0, w + gapIn, 2 * w + gapIn + gapOut].map((x) => strip + margin + x)
  // Every column has the same step between its tools, and is centred.
  const step = most > 1 ? (usable - h) / (most - 1) : 0

  const boxes = new Map<string, Box>()
  columns.forEach((column, c) => column.forEach((n, i) => {
    const y = (usable - h - (column.length - 1) * step) / 2 + i * step
    boxes.set(n.id, { x: lefts[c], y: top + y, w, h, column: c as Box['column'] })
  }))

  // A line from the first column to the last goes between the tools in the middle, never behind one.
  const middles = [...boxes.values()].filter((b) => b.column === 1).sort((a, b) => a.y - b.y)
  // It may also pass above or below them, where the column leaves room.
  const gaps = middles.length ? middles.slice(1).map((b, i) => (middles[i].y + h + b.y) / 2) : []
  if (middles.length && (middles.length === 1 || middles[0].y - top > 44)) gaps.push(middles[0].y - 26, middles.at(-1)!.y + h + 26)
  // Lines that share a gap run side by side, and stay inside it.
  const apart = middles.length > 1 ? clamp(1, ((middles[1].y - middles[0].y - h) / 2 - 6) / 3, 5) : 5
  const ids = [...boxes.keys()]

  const between = (from: string, to: string): Route => {
    const a = boxes.get(from)
    const b = boxes.get(to)
    if (!a && b) return route([curve({ x: strip, y: b.y + h / 2 }, { x: b.x, y: b.y + h / 2 })])
    if (a && !b) return route([curve({ x: a.x + w, y: a.y + h / 2 }, { x: width - strip, y: a.y + h / 2 })])
    if (!a || !b) return route([curve({ x: 0, y: 0 }, { x: 1, y: 0 })])
    const [ay, by] = [a.y + h / 2, b.y + h / 2]
    if (a.column === b.column) {
      const x = a.x + w
      return route([[{ x, y: ay }, { x: x + 44, y: ay }, { x: x + 44, y: by }, { x, y: by }]])
    }
    const forward = a.column < b.column
    const start = { x: forward ? a.x + w : a.x, y: ay }
    const end = { x: forward ? b.x : b.x + w, y: by }
    if (Math.abs(a.column - b.column) === 1 || !gaps.length) return route([curve(start, end)])
    const best = gaps.reduce((x, y) => (Math.abs(y - (ay + by) / 2) < Math.abs(x - (ay + by) / 2) ? y : x))
    const [first, last] = forward ? [from, to] : [to, from]
    const lane = best + ((ids.indexOf(first) * 3 + ids.indexOf(last)) % 7 - 3) * apart
    const [near, away] = forward ? [lefts[1] - 6, lefts[1] + w + 6] : [lefts[1] + w + 6, lefts[1] - 6]
    return route([curve(start, { x: near, y: lane }), curve({ x: near, y: lane }, { x: away, y: lane }), curve({ x: away, y: lane }, end)])
  }
  const nameSize = sizeOfNames(nodes.map((n) => n.tool), w - 24, h, rem)
  return { width, height, nameSize, rem, inner: { left: strip, right: width - strip, top }, boxes, route: between }
}

const LETTER = 0.65 // how wide a letter of a tool's name is, with a little to spare
const READABLE = 18

/** The largest size that suits every name. On narrow boxes a few long names take two lines, so they do not make all the others small. */
function sizeOfNames(names: string[], width: number, height: number, rem: number): number {
  const longest = Math.max(1, ...names.map((n) => n.length))
  const whole = clamp(12, width / (longest * LETTER), 1.625 * rem)
  const twoLines = (name: string, letters: number) => {
    let [lines, used] = [1, 0]
    for (const { length } of name.split(/(?<=[_.-])/)) {
      if (length > letters) return false
      if (used + length > letters) [lines, used] = [lines + 1, 0]
      used += length
    }
    return lines <= 2
  }
  let best = whole
  // As few names on two lines as will do: one more is only worth it below a size that can be read from a distance.
  for (let most = 1; most <= names.length / 3 && best < READABLE; most++) {
    for (let size = 1.4 * rem; size > best; size -= 0.25) {
      const letters = width / (size * LETTER)
      const long = names.filter((n) => n.length > letters)
      const tall = 2 * 1.15 * size + 1.4 * rem
      if (long.length <= most && tall < height - 8 && long.every((n) => twoLines(n, letters))) best = size
    }
  }
  return best
}

/** The shield that stops an attack. It fits between two columns, with room to see the attack arrive. */
export const shieldScale = (layout: Layout) => clamp(2.85, layout.width * 0.00375, 4.5)

/** How far along a line its shield stands: about two thirds, or the first point after that between two columns. */
export function haltOn(layout: Layout, route: Route): number {
  const half = 9 * shieldScale(layout) + 3
  const hidden = ({ x }: Point) => [...layout.boxes.values()].some((b) => x > b.x - half && x < b.x + b.w + half)
  for (let f = 0.66; f < 0.98; f += 0.01) if (!hidden(route.at(f))) return f
  for (let f = 0.65; f > 0.1; f -= 0.01) if (!hidden(route.at(f))) return f
  return 0.66
}

/** How far along its line an attack gets before it touches the shield. */
export function touchOn(layout: Layout, route: Route, halt: number): number {
  const at = route.at(halt)
  const scale = shieldScale(layout)
  let f = halt
  for (; f > 0.02; f -= 0.005) {
    const p = route.at(f)
    if (Math.hypot((p.x - at.x) / (8.6 * scale), (p.y - at.y) / (10.5 * scale)) > 1) break
  }
  return f
}

/** Where the line from a point meets a box. */
export const leaderEnd = (at: Point, near: Point, w: number, h: number): Point =>
  ({ x: clamp(at.x, near.x, at.x + w), y: clamp(at.y, near.y, at.y + h) })

/** The free place nearest a point for a box of this size. It never covers a tool or a line, nor crosses a tool. */
export function freePlace(layout: Layout, near: Point, w: number, h: number, clear: Point[], lines: Point[], apart: number): Point | null {
  const { boxes, width, height, inner } = layout
  const tools = [...boxes.values()]
  const covers = (p: Point, q: Point, by: number) => q.x > p.x - by && q.x < p.x + w + by && q.y > p.y - by && q.y < p.y + h + by
  const free = (p: Point) => {
    if (tools.some((b) => p.x < b.x + b.w + 8 && p.x + w > b.x - 8 && p.y < b.y + b.h + 8 && p.y + h > b.y - 4 - 0.85 * layout.rem)) return false
    if (covers(p, near, apart) || clear.some((q) => covers(p, q, 10)) || lines.some((q) => covers(p, q, 3))) return false
    const end = leaderEnd(p, near, w, h)
    return !Array.from({ length: 21 }, (_, i) => ({ x: near.x + ((end.x - near.x) * i) / 20, y: near.y + ((end.y - near.y) * i) / 20 }))
      .some((q) => tools.some((b) => q.x > b.x - 2 && q.x < b.x + b.w + 2 && q.y > b.y - 2 && q.y < b.y + b.h + 2))
  }
  const across = [...new Set(tools.map((b) => b.x + (b.w - w) / 2))]
  for (let x = 8; x <= width - w - 8; x += 14) across.push(x)
  let best: Point | null = null
  let nearest = Infinity
  for (let y = inner.top - 8; y <= height - h - 6; y += 8) {
    for (const x of across) {
      if (x < 6 || x > width - w - 6) continue
      const end = leaderEnd({ x, y }, near, w, h)
      const far = Math.hypot(end.x - near.x, end.y - near.y) + Math.hypot(x + w / 2 - near.x, y + h / 2 - near.y) / 4
      if (far < nearest && free({ x, y })) {
        nearest = far
        best = { x, y }
      }
    }
  }
  return best
}
