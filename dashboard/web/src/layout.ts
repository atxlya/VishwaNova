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

export function layOut(nodes: GraphNode[], width: number, height: number): Layout {
  const strip = clamp(52, width * 0.065, 96)
  const margin = clamp(24, width * 0.03, 52)
  const top = clamp(44, height * 0.09, 68)
  const columns = ([0, 1, 2] as const).map((c) => nodes.filter((n) => COLUMN[n.column] === c))
  const most = Math.max(1, ...columns.map((c) => c.length))
  const usable = height - top - 12
  const w = clamp(148, width * 0.215, 256)
  const h = Math.min(clamp(56, height * 0.135, 92), usable / most - 14)
  const lefts = [strip + margin, width / 2 - w / 2, width - strip - margin - w]

  const boxes = new Map<string, Box>()
  columns.forEach((column, c) => column.forEach((n, i) => {
    const middle = top + (usable * (i + 0.5)) / column.length
    boxes.set(n.id, { x: lefts[c], y: middle - h / 2, w, h, column: c as Box['column'] })
  }))

  // A line from the first column to the last goes between the tools in the middle, never behind one.
  const middles = [...boxes.values()].filter((b) => b.column === 1).sort((a, b) => a.y - b.y)
  const gaps = middles.length
    ? [middles[0].y - 24, ...middles.slice(1).map((b, i) => (middles[i].y + h + b.y) / 2), middles.at(-1)!.y + h + 24]
    : []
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
  const longest = Math.max(1, ...nodes.map((n) => n.tool.length))
  const nameSize = clamp(12, (w - 26) / (longest * 0.65), clamp(14, width * 0.0172, 21))
  return { width, height, nameSize, inner: { left: strip, right: width - strip, top }, boxes, route: between }
}

/** How far along a line its shield stands: about two thirds, or the first point after that between two columns. */
export function haltOn(layout: Layout, route: Route): number {
  const hidden = ({ x }: Point) => [...layout.boxes.values()].some((b) => x > b.x - 20 && x < b.x + b.w + 20)
  for (let f = 0.66; f < 0.98; f += 0.01) if (!hidden(route.at(f))) return f
  return 0.66
}

/** Where the line from a point meets a box. */
export const leaderEnd = (at: Point, near: Point, w: number, h: number): Point =>
  ({ x: clamp(at.x, near.x, at.x + w), y: clamp(at.y, near.y, at.y + h) })

/** The best free place for a box of this size near a point: off every tool and off what it must not hide. */
export function freePlace(layout: Layout, near: Point, w: number, h: number, keepClear: Point[], margin = 14): Point & { fits: boolean } {
  const hits = (p: Point) => [...layout.boxes.values()].reduce((sum, b) => {
    const x = Math.min(p.x + w, b.x + b.w + 8) - Math.max(p.x, b.x - 8)
    const y = Math.min(p.y + h, b.y + b.h + 8) - Math.max(p.y, b.y - 8)
    return sum + (x > 0 && y > 0 ? x * y : 0)
  }, 0)
  const options: Point[] = []
  for (const y of [near.y + 26, near.y - h - 26, near.y - h / 2]) {
    for (let step = -12; step <= 12; step++) {
      for (let x = -3; x <= 9; x++) {
        options.push({
          x: clamp(8, near.x - (w * x) / 6, layout.width - w - 8),
          y: clamp(layout.inner.top, y + step * 14, layout.height - h - 8),
        })
      }
    }
  }
  const covers = (p: Point, q: Point, by: number) => q.x > p.x - by && q.x < p.x + w + by && q.y > p.y - by && q.y < p.y + h + by
  // The line from the box to the point must not run across a tool either.
  const crosses = (p: Point) => {
    const end = leaderEnd(p, near, w, h)
    return Array.from({ length: 13 }, (_, i) => ({ x: near.x + ((end.x - near.x) * i) / 12, y: near.y + ((end.y - near.y) * i) / 12 }))
      .some((q) => [...layout.boxes.values()].some((b) => q.x > b.x - 2 && q.x < b.x + b.w + 2 && q.y > b.y - 2 && q.y < b.y + b.h + 2))
  }
  const cost = (p: Point) => (crosses(p) ? 1e4 : 0) + (hits(p) ? 1e4 + hits(p) * 10 : 0) + (covers(p, near, 24) ? 1e5 : 0)
    + keepClear.filter((q) => covers(p, q, margin)).length * 900
    + Math.hypot(p.x + w / 2 - near.x, p.y + h / 2 - near.y)
  const best = options.reduce((a, p) => (cost(p) < cost(a) ? p : a))
  return { ...best, fits: !hits(best) && !crosses(best) && !keepClear.some((q) => covers(best, q, 4)) }
}
