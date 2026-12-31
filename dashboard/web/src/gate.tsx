/** The opening picture: calls stream out of an agent, and the visitor holds the gate that stops the planted ones.
 *  An illustration. It shows the idea and counts nothing; the graph further down is the real thing. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { advance, project, resist, spring } from './spring'
import { watchTheme } from './theme'

const HANDLE = 132 // what still shows of the gate when it is up
const COLOURS = ['--call-1', '--call-2', '--call-3', '--call-bad'] as const

type Call = {
  lane: number; x: number; speed: number; long: number; wide: number; colour: number; bad: boolean
  thrown: { y: number; vx: number; vy: number; life: number } | null
}

const between = (low: number, high: number) => low + Math.random() * (high - low)
function call(x: number, bad: boolean): Call {
  const near = Math.random()
  return {
    lane: between(-1, 1), x, bad, thrown: null, speed: between(70, 120) + near * 100, long: between(40, 80) + near * 90,
    wide: bad ? between(2.5, 3.5) : 1 + near * 1.5, colour: bad ? 3 : near > 0.6 ? 0 : near > 0.3 ? 1 : 2,
  }
}

export function GateScene() {
  const field = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const gate = useRef<HTMLButtonElement>(null)
  const leak = useRef<HTMLDivElement>(null)
  const [closed, setClosed] = useState(false)
  const [paused, setPaused] = useState(false)
  // Everything that moves lives here, outside React: the spring is where the gate really is, in pixels below "up".
  const live = useRef({ at: spring(0), travel: 0, held: false, touched: false, paused: false, wake: () => {} })
  const grab = useRef({ from: 0, start: 0, moved: false, trail: [] as { y: number; t: number }[] })

  const send = (down: boolean, velocity = 0) => {
    const { at, travel, wake } = live.current
    at.target = down ? travel : 0
    // A throw may overshoot a little. A press may not.
    at.damping = Math.abs(velocity) > 200 ? 0.8 : 1
    at.response = 0.4
    if (velocity) at.velocity = velocity
    setClosed(down)
    wake()
  }

  useEffect(() => {
    const box = field.current!
    const pen = canvas.current!.getContext('2d')!
    const now = live.current
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let [width, height, gateX, last, frame, seen] = [0, 0, 0, 0, 0, true]
    let colours: string[] = []
    let calls: Call[] = []

    const paint = () => {
      const style = getComputedStyle(box) // the picture is dark in both themes
      colours = COLOURS.map((c) => style.getPropertyValue(c).trim())
    }
    /** The lanes run together at the gate, and apart again after it. */
    const laneY = (lane: number, x: number) => {
      const reach = (x - gateX) / (width * 0.24)
      const spread = height * 0.47 * (1 - 0.6 * Math.exp(-reach * reach))
      return height / 2 + lane * spread + Math.sin(x * 0.006 + lane * 5) * height * 0.018
    }
    const draw = (seconds: number) => {
      const edge = now.at.value + HANDLE // how far down the gate reaches
      const face = gateX - 34
      pen.clearRect(0, 0, width, height)
      for (const c of calls) {
        const before = c.x
        if (c.thrown) {
          const t = c.thrown
          t.vy += 620 * seconds
          c.x += t.vx * seconds
          t.y += t.vy * seconds
          t.life -= seconds
          if (t.life <= 0) Object.assign(c, call(between(-160, -20), true))
        } else {
          c.x += c.speed * seconds
          const y = laneY(c.lane, face)
          if (c.bad && before <= face && c.x > face && y < edge && y > edge - height - HANDLE) {
            c.x = face
            c.thrown = { y, vx: -c.speed * between(0.3, 1.1), vy: -between(90, 330), life: between(1.6, 2.6) }
          }
          if (c.x - c.long > width) Object.assign(c, call(between(-160, -20), c.bad))
        }
        pen.lineWidth = c.wide
        pen.strokeStyle = colours[c.colour]
        pen.globalAlpha = c.thrown ? Math.min(1, c.thrown.life) : 1
        pen.beginPath()
        if (c.thrown) {
          const pace = Math.hypot(c.thrown.vx, c.thrown.vy) || 1
          pen.moveTo(c.x, c.thrown.y)
          pen.lineTo(c.x - (c.thrown.vx / pace) * c.long * 0.6, c.thrown.y - (c.thrown.vy / pace) * c.long * 0.6)
        } else {
          // A bright head and a faint tail, so each call reads as a light passing
          const head = c.x - c.long * 0.3
          pen.moveTo(c.x, laneY(c.lane, c.x))
          pen.lineTo(head, laneY(c.lane, head))
          pen.stroke()
          pen.globalAlpha = 0.28
          pen.beginPath()
          pen.moveTo(head, laneY(c.lane, head))
          pen.lineTo(c.x - c.long, laneY(c.lane, c.x - c.long))
        }
        pen.stroke()
      }
      pen.globalAlpha = 1
      gate.current!.style.transform = `translate3d(0, ${now.at.value}px, 0)`
      leak.current!.style.opacity = `${Math.max(0, Math.min(1, 1 - now.at.value / (now.travel || 1)))}`
    }
    const tick = (time: number) => {
      const seconds = Math.min(0.032, (time - last) / 1000)
      last = time
      const moving = !now.held && advance(now.at, seconds)
      const stopped = now.paused || still.matches
      draw(stopped ? 0 : seconds)
      frame = seen && (!stopped || moving || now.held) ? requestAnimationFrame(tick) : 0
    }
    const wake = () => {
      if (frame) return
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
    now.wake = wake

    const size = new ResizeObserver(([entry]) => {
      const down = now.at.target > 0
      ;({ width, height } = entry.contentRect)
      const dense = Math.min(2, devicePixelRatio)
      Object.assign(canvas.current!, { width: width * dense, height: height * dense })
      pen.setTransform(dense, 0, 0, dense, 0, 0)
      pen.lineCap = 'round'
      gateX = gate.current!.offsetLeft + gate.current!.offsetWidth / 2
      now.travel = height - HANDLE
      if (down) [now.at.value, now.at.target] = [now.travel, now.travel]
      const wanted = Math.round(Math.min(300, width * 0.2 + 40))
      calls = Array.from({ length: wanted }, (_, i) => call(between(-60, width), i % 7 === 0))
      wake()
    })
    size.observe(box)
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting
      if (seen) wake()
    })
    sight.observe(box)
    const unwatch = watchTheme(() => { paint(); wake() })
    paint()
    // Shown open first, so that the danger is seen, and then closed once unless the visitor got there first.
    const lesson = setTimeout(() => { if (!now.touched) send(true) }, still.matches ? 0 : 2600)
    return () => {
      cancelAnimationFrame(frame)
      frame = 0
      clearTimeout(lesson)
      size.disconnect()
      sight.disconnect()
      unwatch()
    }
  }, [])

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const now = live.current
    now.touched = now.held = true
    grab.current = { from: now.at.value, start: e.clientY, moved: false, trail: [{ y: e.clientY, t: e.timeStamp }] }
    now.at.velocity = 0
    now.wake()
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const now = live.current
    if (!now.held) return
    const g = grab.current
    const by = e.clientY - g.start
    if (Math.abs(by) > 6) g.moved = true
    g.trail = [...g.trail.filter((p) => e.timeStamp - p.t < 90), { y: e.clientY, t: e.timeStamp }]
    const wanted = g.from + by
    now.at.value = wanted < 0 ? resist(wanted, now.travel) : wanted > now.travel ? now.travel + resist(wanted - now.travel, now.travel) : wanted
  }
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const now = live.current
    if (!now.held) return
    now.held = false
    const g = grab.current
    if (!g.moved) return now.wake() // a press: the click that follows decides
    const first = g.trail[0]
    const velocity = e.timeStamp > first.t ? ((e.clientY - first.y) / (e.timeStamp - first.t)) * 1000 : 0
    send(now.at.value + project(velocity) > now.travel / 2, velocity)
  }
  const press = () => {
    if (grab.current.moved) { grab.current.moved = false; return } // the end of a drag, not a press
    live.current.touched = true
    send(!closed)
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    live.current.touched = true
    send(e.key === 'ArrowDown')
  }

  return (
    <figure className="gatefield">
      <div className="gate-box" ref={field}>
        <div className="gate-leak" ref={leak} aria-hidden="true" />
        <canvas ref={canvas} aria-hidden="true" />
        <button ref={gate} className="gate" role="switch" aria-checked={closed} aria-label="Gateway" onClick={press} onKeyDown={keys}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="gate-grip" aria-hidden="true"><b>{closed ? 'On' : 'Off'}</b><i /><i /><i /></span>
        </button>
      </div>
      <figcaption>
        <p><b>{closed ? 'Gateway on.' : 'Gateway off.'}</b> {closed ? 'The planted calls stop here. Normal work goes through.' : 'The calls a stranger planted get out, in red.'}</p>
        <p className="gate-hint">Drag the gate, or press it. This is an illustration.</p>
        <button className="quiet" aria-pressed={paused} onClick={() => {
          live.current.paused = !paused
          setPaused(!paused)
          live.current.wake()
        }}>{paused ? 'Play motion' : 'Pause motion'}</button>
      </figcaption>
    </figure>
  )
}
