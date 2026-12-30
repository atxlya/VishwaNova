/** A spring in the two numbers a designer thinks in. It starts from where the thing is and how fast it moves. */
export type Spring = { value: number; velocity: number; target: number; damping: number; response: number }

export const spring = (value: number): Spring => ({ value, velocity: 0, target: value, damping: 1, response: 0.4 })

/** Moves the spring on by some seconds, in steps small enough to stay exact. Says whether it still moves. */
export function advance(s: Spring, seconds: number): boolean {
  const stiffness = (2 * Math.PI / s.response) ** 2
  const drag = (4 * Math.PI * s.damping) / s.response
  for (let left = seconds; left > 0; left -= 0.004) {
    const step = Math.min(left, 0.004)
    s.velocity += (-stiffness * (s.value - s.target) - drag * s.velocity) * step
    s.value += s.velocity * step
  }
  const rests = Math.abs(s.value - s.target) < 0.05 && Math.abs(s.velocity) < 1
  if (rests) [s.value, s.velocity] = [s.target, 0]
  return !rests
}

/** Where a throw would come to rest, as scrolling does. */
export const project = (velocity: number, rate = 0.99) => (velocity / 1000) * rate / (1 - rate)

/** Past an edge, a thing follows less and less. */
export const resist = (over: number, size: number) => (over * size * 0.55) / (size + 0.55 * Math.abs(over))
