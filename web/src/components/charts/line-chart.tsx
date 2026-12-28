// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { curveMonotoneX, line } from 'd3-shape'
import { type PointerEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { formatDay } from '@/lib/calendar'
import { cn } from '@/lib/utils'

import { type Active, ChartFrame, ChartTooltip } from './chart'
import { tween, useFollow, useSpring } from './motion'
import { axisTicks, dateScale, dayLabel, MARGIN, nearest, type Point, type Size } from './plot'

/** Room for round line ends at the edges of the plot. */
const PAD = 8
const FOLLOW = { stiffness: 300, damping: 30 }
const HIGHLIGHT = { stiffness: 180, damping: 28 }

/** `value`, moving smoothly to each new one. */
function useTweened(value: number): number {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useLayoutEffect(() => {
    const start = from.current
    if (start === value) return
    return tween(500, (p) => {
      from.current = start + (value - start) * p
      setShown(from.current)
    })
  }, [value])
  return shown
}

/** One line of counts over time. `range` limits the dates in view, e.g. from a `ChartBrush`. */
export function LineChart({
  title,
  label,
  dateLabel,
  points,
  range: [from, to],
  color,
}: {
  title: string
  /** What the values are, e.g. "Commits". */
  label: string
  dateLabel: string
  points: Point[]
  range: [Date, Date]
  color: string
}) {
  const [active, setActive] = useState<Active>(null)
  const start = from.getTime()
  const end = to.getTime()
  const shown = useMemo(
    () => points.filter((p) => p.date.getTime() >= start && p.date.getTime() <= end),
    [points, start, end],
  )
  // The point may have left the view since.
  const current = active && shown[active.index] ? active : null
  return (
    <ChartFrame
      title={title}
      columns={[dateLabel, label]}
      rows={shown.map((p) => [dayLabel(p.date), String(p.value)])}
      active={current}
      setActive={setActive}
    >
      {(size) => <Plot {...{ size, label, color, points, shown, from, to, active: current, setActive }} />}
    </ChartFrame>
  )
}

function Plot({
  size,
  label,
  color,
  points,
  shown,
  from,
  to,
  active,
  setActive,
}: {
  size: Size
  label: string
  color: string
  points: Point[]
  shown: Point[]
  from: Date
  to: Date
  active: Active
  setActive: (active: Active) => void
}) {
  const id = useId()
  const width = Math.max(0, size.width - MARGIN.left - MARGIN.right)
  const height = Math.max(0, size.height - MARGIN.top - MARGIN.bottom)
  const ticks = axisTicks(Math.max(...shown.map((p) => p.value), 0) * 1.1)
  // The axis and the dates in view slide to their new place.
  const top = useTweened(ticks[ticks.length - 1])
  const viewFrom = useTweened(from.getTime())
  const viewTo = useTweened(to.getTime())
  const x = dateScale(new Date(viewFrom), new Date(viewTo), width)
  const y = (value: number) => height - (value / top) * height

  // All the points, so the line runs in from outside the view while it slides.
  const path =
    line<Point>()
      .x((p) => x(p.date))
      .y((p) => y(p.value))
      // Never goes below zero between two points.
      .curve(curveMonotoneX)(points) ?? ''
  const reveal = useRef<SVGRectElement>(null)
  const [revealed, setRevealed] = useState(false)
  useLayoutEffect(() => {
    if (revealed) return
    return tween(1100, (p) => {
      reveal.current?.setAttribute('width', String((width + PAD) * p))
      if (p === 1) setRevealed(true)
    })
  }, [revealed, width])

  const point = active ? shown[active.index] : null
  const activeX = point ? x(point.date) : null
  const every = Math.max(1, Math.ceil((shown.length - 1) / Math.max(1, Math.min(4, Math.floor(width / 80)))))

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const index = nearest(shown, x, e.clientX - e.currentTarget.getBoundingClientRect().left - MARGIN.left)
    if (index !== active?.index || active.instant) setActive({ index, instant: false })
  }

  return (
    <>
      <svg
        aria-hidden
        width={size.width}
        height={size.height}
        className="absolute inset-0 cursor-crosshair overflow-visible"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
      >
        <defs>
          <clipPath id={`${id}reveal`}>
            <rect ref={reveal} y={-PAD} height={height + PAD * 2} width={revealed ? width + PAD : 0} />
          </clipPath>
          <linearGradient id={`${id}fade`}>
            <stop offset="0%" stopColor="white" stopOpacity={0} />
            <stop offset="10%" stopColor="white" />
            <stop offset="90%" stopColor="white" />
            <stop offset="100%" stopColor="white" stopOpacity={0} />
          </linearGradient>
          <mask id={`${id}grid`}>
            <rect width={width} height={height + 1} fill={`url(#${id}fade)`} />
          </mask>
        </defs>
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          <rect width={width} height={height} fill="transparent" />
          <g mask={`url(#${id}grid)`}>
            {ticks.map((t) => (
              <line key={t} x2={width} y1={y(t)} y2={y(t)} className="stroke-border [stroke-dasharray:4_4]" />
            ))}
          </g>
          {ticks.map((t) => (
            <text key={t} x={-8} y={y(t)} dominantBaseline="middle" textAnchor="end" className="fill-muted-foreground tabular-nums">
              {t.toLocaleString()}
            </text>
          ))}
          {shown.map((p, i) => {
            // Counted from the end, so the newest date always has its label.
            if ((shown.length - 1 - i) % every !== 0) return null
            const away = activeX === null ? Infinity : Math.abs(x(p.date) - activeX)
            return (
              <text
                key={p.date.getTime()}
                y={height + MARGIN.bottom - 12}
                textAnchor="middle"
                className="fill-muted-foreground tabular-nums transition-opacity duration-400"
                // Makes room for the date below the active point.
                style={{ opacity: Math.min(1, Math.max(0, (away - 50) / 20)), transform: `translateX(${x(p.date)}px)` }}
              >
                {dayLabel(p.date)}
              </text>
            )
          })}
          <g clipPath={`url(#${id}reveal)`}>
            <path
              d={path}
              stroke={color}
              strokeWidth={2.5}
              strokeLinecap="round"
              className={cn('fill-none transition-opacity duration-400', active && 'opacity-30')}
            />
          </g>
          {active && point && (
            <Marker
              {...{ path, color, height }}
              instant={active.instant}
              x={x(point.date)}
              y={y(point.value)}
              from={x(shown[Math.max(0, active.index - 1)].date)}
              to={x(shown[Math.min(shown.length - 1, active.index + 1)].date)}
            />
          )}
        </g>
      </svg>
      <ChartTooltip
        size={size}
        instant={active?.instant ?? false}
        info={
          point && {
            x: x(point.date) + MARGIN.left,
            y: MARGIN.top,
            title: formatDay(point.date, { weekday: 'short', month: 'short', day: 'numeric' }),
            label,
            value: point.value.toLocaleString(),
            color,
          }
        }
      />
      <DatePill shown={shown} active={active} x={activeX === null ? null : activeX + MARGIN.left} />
    </>
  )
}

/** The vertical line, the dot, and the bright part of the line around the active point. */
function Marker({
  x,
  y,
  from,
  to,
  height,
  path,
  color,
  instant,
}: {
  x: number
  y: number
  from: number
  to: number
  height: number
  path: string
  color: string
  instant: boolean
}) {
  const id = useId()
  const cursor = useRef<SVGRectElement>(null)
  const dot = useRef<SVGCircleElement>(null)
  const band = useRef<SVGRectElement>(null)
  const follow = useSpring(FOLLOW, (v) => {
    cursor.current?.setAttribute('x', String(v - 0.5))
    dot.current?.setAttribute('cx', String(v))
  })
  const dotY = useSpring(FOLLOW, (v) => dot.current?.setAttribute('cy', String(v)))
  const bandX = useSpring(HIGHLIGHT, (v) => band.current?.setAttribute('x', String(v)))
  const bandWidth = useSpring(HIGHLIGHT, (v) => band.current?.setAttribute('width', String(Math.max(0, v))))
  useFollow(follow, x, instant)
  useFollow(dotY, y, instant)
  useFollow(bandX, from, instant)
  useFollow(bandWidth, to - from, instant)
  return (
    <g className="pointer-events-none">
      <defs>
        <clipPath id={`${id}band`}>
          <rect ref={band} y={-PAD} height={height + PAD * 2} />
        </clipPath>
        <linearGradient id={`${id}cursor`} x2="0" y2="1">
          <stop offset="0%" stopColor="var(--muted-foreground)" stopOpacity={0} />
          <stop offset="10%" stopColor="var(--muted-foreground)" />
          <stop offset="90%" stopColor="var(--muted-foreground)" />
          <stop offset="100%" stopColor="var(--muted-foreground)" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={path} clipPath={`url(#${id}band)`} stroke={color} strokeWidth={2.5} strokeLinecap="round" className="fill-none" />
      <rect ref={cursor} width={1} height={height} fill={`url(#${id}cursor)`} />
      <circle ref={dot} r={5} fill={color} strokeWidth={2} className="stroke-card" />
    </g>
  )
}

/** The date under the active point; its month and day roll to the next one. */
function DatePill({ shown, active, x }: { shown: Point[]; active: Active; x: number | null }) {
  const pill = useRef<HTMLDivElement>(null)
  const left = useSpring(FOLLOW, (v) => pill.current?.style.setProperty('left', `${v}px`))
  useFollow(left, x, active?.instant ?? false)
  if (!active) return null
  const months = shown.map((p) => formatDay(p.date, { month: 'short' }))
  const names = months.filter((m, i) => m !== months[i - 1])
  const month = months.slice(1, active.index + 1).filter((m, i) => m !== months[i]).length
  const roll = (index: number) => ({ transform: `translateY(${-24 * index}px)` })
  return (
    <div
      ref={pill}
      aria-hidden
      className="pointer-events-none absolute bottom-1 flex h-6 -translate-x-1/2 gap-1 overflow-hidden rounded-full bg-foreground px-3 leading-6 font-medium text-background *:transition-transform *:duration-300"
    >
      <div style={roll(month)}>
        {names.map((m, i) => (
          <div key={i}>{m}</div>
        ))}
      </div>
      <div className="text-center tabular-nums" style={roll(active.index)}>
        {shown.map((p) => (
          <div key={p.date.getTime()}>{p.date.getDate()}</div>
        ))}
      </div>
    </div>
  )
}

