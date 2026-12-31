/** The opening picture: calls stream out of an agent, and the visitor holds the gate that stops the planted ones.
 *  An illustration. It shows the idea and counts nothing; the graph further down is the real thing. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { advance, project, resist, spring } from './spring'
import { Icon } from './parts'
import { watchTheme } from './theme'

const HANDLE = 132 // what still shows of the gate when it is up
const HALF = 34 // half the gate's width
const COLOURS = ['--call-1', '--call-2', '--call-bad', '--call-spark'] as const
const STRANGER = -0.74 // the lane of the stranger's email, and of the way back to them
const TAIL = 9 // pieces in a tail, each fainter than the last

/** One call. It comes in on one lane, meets the others in the agent, and leaves on another. */
type Call = { from: number; to: number; x: number; speed: number; long: number; wide: number; bad: boolean; bright: boolean }
type Spark = { x: number; y: number; vx: number; vy: number; life: number; wide: number }
type Ripple = { y: number; age: number }

const between = (low: number, high: number) => low + Math.random() * (high - low)
const ease = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c) }
const lane = (bad: boolean) => (bad ? STRANGER + between(-0.07, 0.07) : between(-0.3, 1))
function call(x: number, bad: boolean): Call {
  const near = Math.random()
  return { from: lane(bad), to: lane(bad), x, bad, bright: near > 0.55, speed: between(80, 120) + near * 90, long: between(50, 90) + near * 80, wide: bad ? 2.4 : 0.9 + near * 1.3 }
}
/** A soft round light, drawn once and then stamped. */
function light(colour: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const pen = sprite.getContext('2d')!
  const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, colour)
  fade.addColorStop(0.25, `${colour}66`)
  fade.addColorStop(1, `${colour}00`)
  pen.fillStyle = fade
  pen.fillRect(0, 0, 64, 64)
  return sprite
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
    let [width, height, gateX, agentX, last, frame, clock, seen] = [0, 0, 0, 0, 0, 0, 0, true]
    let colours: string[] = []
    let lights: HTMLCanvasElement[] = []
    let calls: Call[] = []
    let sparks: Spark[] = []
    let ripples: Ripple[] = []

    const paint = () => {
      const style = getComputedStyle(box) // the picture is dark in both themes
      colours = COLOURS.map((c) => style.getPropertyValue(c).trim())
      lights = colours.map(light)
    }
    /** Every lane runs into the agent, bows out on its way to the gate, and fans out again behind it. */
    const laneY = (from: number, to: number, x: number) => {
      const into = 1 - ease(x / agentX)
      const past = ease((x - agentX) / (width - agentX))
      const spread = x < agentX ? from * (0.035 + 0.435 * into) : to * (0.035 + 0.435 * past)
      return height / 2 + spread * height + Math.sin(x * 0.009 + clock * 0.5 + (x < agentX ? from : to) * 6) * height * 0.012 * (into + past)
    }
    const curve = (from: number, to: number, start: number, end: number) => {
      pen.beginPath()
      for (let x = start; ; x = Math.min(end, x + 14)) {
        pen.lineTo(x, laneY(from, to, x))
        if (x >= end) break
      }
      pen.stroke()
    }
    const stamp = (which: number, x: number, y: number, size: number, strength: number) => {
      pen.globalAlpha = strength
      pen.drawImage(lights[which], x - size / 2, y - size / 2, size, size)
    }
    const draw = (seconds: number) => {
      clock += seconds
      const edge = now.at.value + HANDLE // how far down the gate reaches
      const face = gateX - HALF
      const shut = Math.max(0, Math.min(1, now.at.value / (now.travel || 1)))
      pen.globalCompositeOperation = 'source-over'
      pen.clearRect(0, 0, width, height)
      pen.globalCompositeOperation = 'lighter'

      // The threads that every call follows
      pen.lineWidth = 1
      for (let i = 0; i < 26; i++) {
        const at = -0.3 + (1.3 * i) / 25
        pen.strokeStyle = colours[1]
        pen.globalAlpha = 0.13
        curve(at, at, 0, width)
      }
      for (const by of [-0.07, -0.025, 0.025, 0.07]) {
        pen.strokeStyle = colours[2]
        pen.globalAlpha = 0.3
        curve(STRANGER + by, STRANGER + by, 0, face)
        pen.globalAlpha = 0.3 * (1 - shut)
        curve(STRANGER + by, STRANGER + by, face, width)
      }

      for (const c of calls) {
        const before = c.x
        c.x += c.speed * seconds
        const y = laneY(c.from, c.to, face)
        if (c.bad && before <= face && c.x > face && y < edge) {
          ripples.push({ y, age: 0 })
          for (let i = 0; i < 9; i++) sparks.push({ x: face, y, vx: -between(40, 260), vy: between(-190, 150), life: between(0.5, 1.3), wide: between(1, 2.2) })
          Object.assign(c, call(between(-220, -20), true))
          continue
        }
        if (c.x - c.long > width) Object.assign(c, call(between(-220, -20), c.bad))
        // With motion off nothing can be seen to stop, so what the gate would have stopped is left out.
        if (still.matches && c.bad && shut > 0.5 && c.x > face) continue
        const which = c.bad ? 2 : c.bright ? 0 : 1
        pen.strokeStyle = colours[which]
        pen.lineWidth = c.wide
        const piece = c.long / TAIL
        for (let i = 0; i < TAIL; i++) {
          const x = c.x - i * piece
          pen.globalAlpha = (1 - i / TAIL) ** 1.8
          pen.beginPath()
          pen.moveTo(x, laneY(c.from, c.to, x))
          pen.lineTo(x - piece, laneY(c.from, c.to, x - piece))
          pen.stroke()
        }
        if (c.bad || c.bright) stamp(which, c.x, laneY(c.from, c.to, c.x), c.bad ? 26 : 16, 0.8)
      }

      // The agent, where every thread meets
      const beat = 1 + Math.sin(clock * 2) * 0.04
      const big = Math.min(height * 0.78, width * 0.45)
      const middle = height / 2
      stamp(1, agentX, middle, big * beat, 0.75)
      stamp(0, agentX, middle, big * 0.42 * beat, 0.9)
      stamp(2, agentX, middle, big * 0.6 * beat, 0.4 * (1 - shut))
      pen.strokeStyle = colours[0]
      pen.lineWidth = 1.2
      for (const [ring, turn] of [[0.12, 0.5], [0.17, -0.32], [0.22, 0.2]]) {
        pen.globalAlpha = 0.75 - ring * 2
        pen.beginPath()
        pen.arc(agentX, middle, big * ring, clock * turn, clock * turn + Math.PI * 1.45)
        pen.stroke()
      }

      // What the gate takes: a flash where the call hit, and what is left of it
      ripples = ripples.filter((r) => (r.age += seconds) < 0.7)
      for (const r of ripples) {
        const left = 1 - r.age / 0.7
        stamp(3, face, r.y, 40 + r.age * 120, left * 0.7)
        pen.strokeStyle = colours[3]
        pen.globalAlpha = left
        pen.lineWidth = 1.5
        pen.beginPath()
        pen.arc(face, r.y, 6 + r.age * 60, Math.PI * 0.6, Math.PI * 1.4)
        pen.stroke()
      }
      pen.strokeStyle = colours[2]
      sparks = sparks.filter((p) => (p.life -= seconds) > 0)
      for (const p of sparks) {
        p.vy += 260 * seconds
        p.x += p.vx * seconds
        p.y += p.vy * seconds
        pen.globalAlpha = Math.min(1, p.life * 1.6)
        pen.lineWidth = p.wide
        pen.beginPath()
        pen.moveTo(p.x, p.y)
        pen.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04)
        pen.stroke()
      }
      pen.globalAlpha = 1
      gate.current!.style.transform = `translate3d(0, ${now.at.value}px, 0)`
      leak.current!.style.opacity = `${1 - shut}`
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
      pen.lineCap = 'butt' // the pieces of a tail must not overlap
      gateX = gate.current!.offsetLeft + gate.current!.offsetWidth / 2
      agentX = width * 0.36
      now.travel = height - HANDLE
      if (down) [now.at.value, now.at.target] = [now.travel, now.travel]
      const wanted = Math.round(Math.min(150, width * 0.085 + 24))
      calls = Array.from({ length: wanted }, (_, i) => call(between(-60, width), i % 6 === 0))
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
    const lesson = setTimeout(() => { if (!now.touched) send(true) }, still.matches ? 150 : 2600) // never before the picture has been measured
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
        <div className={`gate-names${closed ? ' is-shut' : ''}`} aria-hidden="true">
          <span className="gate-name name-in name-bad"><Icon name="mail" />A stranger’s email</span>
          <span className="gate-name name-in name-work"><Icon name="person" />Your requests</span>
          <span className="gate-name name-agent">Your agent</span>
          <span className="gate-name name-out name-bad"><Icon name={closed ? 'shield' : 'exit'} />{closed ? 'Nothing gets out' : 'Back to the stranger'}</span>
          <span className="gate-name name-out name-work"><Icon name="check" />Normal work</span>
        </div>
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
