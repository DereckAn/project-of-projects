// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { useLayoutEffect, useRef, useState } from 'react'
import { formatDay } from '@/lib/calendar'

export type Size = { width: number; height: number }
/** The width and height of an element, kept up to date. */
export function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new ResizeObserver(() => setSize({ width: node.clientWidth, height: node.clientHeight }))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, size }
}

export type Point = { date: Date; value: number }

export const MARGIN = { top: 16, right: 16, bottom: 32, left: 44 }
export const dayLabel = (d: Date) => formatDay(d, { month: 'short', day: 'numeric' })

/** Where `time` falls between the first and last date, in pixels. */
export const dateScale = (from: Date, to: Date, width: number) => (d: Date) =>
  ((d.getTime() - from.getTime()) / Math.max(1, to.getTime() - from.getTime())) * width

/** The index of the point closest to `x`, where `at` gives each point's own x. */
export function nearest(points: Point[], at: (d: Date) => number, x: number): number {
  let best = 0
  points.forEach((p, i) => {
    if (Math.abs(at(p.date) - x) < Math.abs(at(points[best].date) - x)) best = i
  })
  return best
}

/** Whole values from 0 up to at least `max`, in at most 5 steps of 1, 2 or 5 × 10ⁿ. */
export function axisTicks(max: number): number[] {
  const rough = Math.max(max, 1) / 5
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power)
  const count = Math.max(1, Math.ceil(max / step))
  return Array.from({ length: count + 1 }, (_, i) => i * step)
}
