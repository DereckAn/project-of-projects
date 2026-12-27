// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { useLayoutEffect, useRef, useState } from 'react'

type SpringConfig = { stiffness: number; damping: number }

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const ease = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (2 - 2 * t) ** 5 / 2)

/** Calls `onUpdate` with an eased progress from 0 to 1 over `duration` ms. Returns how to stop it. */
export function tween(duration: number, onUpdate: (progress: number) => void, delay = 0): () => void {
  if (reducedMotion()) {
    onUpdate(1)
    return () => {}
  }
  const start = performance.now() + delay
  let id = requestAnimationFrame(function step(time) {
    const t = Math.min(1, Math.max(0, (time - start) / duration))
    onUpdate(ease(t))
    if (t < 1) id = requestAnimationFrame(step)
  })
  return () => cancelAnimationFrame(id)
}

/** A spring whose target can change midway without losing its speed. */
export class Spring {
  private value = 0
  private velocity = 0
  private target = 0
  private last = 0
  private id = 0

  private config: SpringConfig
  private onUpdate: (value: number) => void

  constructor(config: SpringConfig, onUpdate: (value: number) => void) {
    this.config = config
    this.onUpdate = onUpdate
  }

  set(target: number) {
    if (reducedMotion()) return this.jump(target)
    this.target = target
    if (this.id) return
    this.last = performance.now()
    this.id = requestAnimationFrame(this.step)
  }

  jump(value: number) {
    this.stop()
    this.value = this.target = value
    this.velocity = 0
    this.onUpdate(value)
  }

  stop() {
    cancelAnimationFrame(this.id)
    this.id = 0
  }

  private step = (time: number) => {
    // Small fixed steps stay stable; a long pause (hidden tab) is cut short.
    let left = Math.min(0.064, Math.max(0, (time - this.last) / 1000))
    this.last = time
    for (; left > 0; left -= 0.004) {
      const dt = Math.min(left, 0.004)
      const force = this.config.stiffness * (this.target - this.value) - this.config.damping * this.velocity
      this.velocity += force * dt
      this.value += this.velocity * dt
    }
    if (Math.abs(this.velocity) < 0.01 && Math.abs(this.target - this.value) < 0.005) return this.jump(this.target)
    this.onUpdate(this.value)
    this.id = requestAnimationFrame(this.step)
  }
}

/** A spring that writes straight to the DOM through `apply`, so following the pointer never re-renders. */
export function useSpring(config: SpringConfig, apply: (value: number) => void): Spring {
  const latest = useRef(apply)
  useLayoutEffect(() => {
    latest.current = apply
  })
  // oxlint-disable-next-line react/refs -- read when the spring moves, not while rendering
  const [spring] = useState(() => new Spring(config, (v) => latest.current(v)))
  useLayoutEffect(() => () => spring.stop(), [spring])
  return spring
}

/** Moves `spring` to `target`. It jumps there when it first shows and on keyboard moves (`instant`). */
export function useFollow(spring: Spring, target: number | null, instant: boolean) {
  const shown = useRef(false)
  useLayoutEffect(() => {
    if (target !== null) {
      if (shown.current && !instant) spring.set(target)
      else spring.jump(target)
    }
    shown.current = target !== null
  }, [spring, target, instant])
}
