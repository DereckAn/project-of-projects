// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { area, curveMonotoneX, line } from 'd3-shape'
import { type KeyboardEvent, type PointerEvent, useRef } from 'react'

import { dateScale, dayLabel, MARGIN, nearest, type Point, useSize } from './plot'

/** First and last index in view. */
export type Range = [number, number]

const HEIGHT = 64

/** All the points in a strip, with a window to move or resize that picks which ones a chart shows. */
export function ChartBrush({
  label,
  points,
  range,
  setRange,
  color,
}: {
  label: string
  points: Point[]
  range: Range
  setRange: (range: Range) => void
  color: string
}) {
  const { ref, size } = useSize()
  const drag = useRef<{ part: string; from: number; range: Range } | null>(null)
  const width = Math.max(0, size.width - MARGIN.left - MARGIN.right)
  const last = points.length - 1
  if (last < 1) return null

  const x = dateScale(points[0].date, points[last].date, width)
  const top = Math.max(...points.map((p) => p.value), 1)
  const y = (p: Point) => HEIGHT - 6 - (p.value / top) * (HEIGHT - 12)
  const [start, end] = range
  const left = x(points[start].date)
  const right = x(points[end].date)

  const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
  const move = (by: number, [a, b] = range): Range => {
    const to = clamp(a + by, 0, last - (b - a))
    return [to, to + b - a]
  }

  const indexAt = (e: PointerEvent<SVGSVGElement>) =>
    nearest(points, x, e.clientX - e.currentTarget.getBoundingClientRect().left - MARGIN.left)

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    const from = indexAt(e)
    drag.current = { part: (e.target as Element).getAttribute('data-part') ?? 'new', from, range }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    if (!drag.current) return
    const { part, from, range: before } = drag.current
    const to = indexAt(e)
    if (part === 'move') setRange(move(to - from, before))
    else if (part === 'start') setRange([clamp(to, 0, before[1] - 1), before[1]])
    else if (part === 'end') setRange([before[0], clamp(to, before[0] + 1, last)])
    else if (to !== from) setRange([Math.min(from, to), Math.max(from, to)])
  }

  function onKeyDown(e: KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -last, End: last }[e.key]
    if (!by) return
    e.preventDefault()
    setRange(e.shiftKey ? [start, clamp(end + by, start + 1, last)] : move(by))
  }

  const curve = { x: (p: Point) => x(p.date), y }
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={start}
      aria-valuetext={`${dayLabel(points[start].date)} to ${dayLabel(points[end].date)}`}
      onKeyDown={onKeyDown}
      className="relative w-full shrink-0 touch-none rounded-lg outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ height: HEIGHT }}
    >
      <svg
        aria-hidden
        width={size.width}
        height={HEIGHT}
        className="absolute inset-0 overflow-visible"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <g transform={`translate(${MARGIN.left},0)`}>
          <rect width={width} height={HEIGHT} rx={6} className="fill-foreground/[0.03]" />
          <path
            d={area<Point>().x(curve.x).y0(HEIGHT - 6).y1(y).curve(curveMonotoneX)(points) ?? ''}
            fill={color}
            fillOpacity={0.14}
          />
          <path
            d={line<Point>().x(curve.x).y(y).curve(curveMonotoneX)(points) ?? ''}
            stroke={color}
            strokeWidth={1.5}
            className="fill-none opacity-60"
          />
          <rect width={Math.max(0, left)} height={HEIGHT} className="fill-card/70" />
          <rect x={right} width={Math.max(0, width - right)} height={HEIGHT} className="fill-card/70" />
          <rect
            data-part="move"
            x={left}
            width={Math.max(0, right - left)}
            height={HEIGHT}
            rx={4}
            className="cursor-grab fill-transparent stroke-foreground/12 active:cursor-grabbing"
          />
          {(
            [
              ['start', left],
              ['end', right],
            ] as const
          ).map(([part, at]) => (
            <g key={part}>
              <rect
                x={at - 2}
                y={HEIGHT / 2 - 12}
                width={4}
                height={24}
                rx={2}
                className="pointer-events-none fill-foreground/60"
              />
              {/* Easier to grab than the handle itself. */}
              <rect data-part={part} x={at - 12} width={24} height={HEIGHT} className="cursor-ew-resize fill-transparent" />
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}
