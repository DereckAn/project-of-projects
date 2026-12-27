// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { arc } from 'd3-shape'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

import { type Active, ChartFrame, ChartTooltip } from './chart'
import { tween, useSpring } from './motion'
import type { Size } from './plot'

export type RingPart = { label: string; value: number; color: string }

const THICKNESS = 12
const GAP = 6
const INNER = 60
const TURN = 2 * Math.PI

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })

/** A ring from 9 o'clock, clockwise, `share` of a full turn long. */
function ringPath(inner: number, outer: number, share: number): string {
  if (share <= 0.0002) return ''
  const angles = { innerRadius: inner, outerRadius: outer, startAngle: -TURN / 4, endAngle: -TURN / 4 + TURN * share }
  return arc().cornerRadius((outer - inner) / 2)(angles) ?? ''
}

/** One ring per part, each out of the total of all of them. The first is the outermost. */
export function RingChart({ title, unit, parts }: { title: string; unit: string; parts: RingPart[] }) {
  const [active, setActive] = useState<Active>(null)
  const total = parts.reduce((sum, p) => sum + p.value, 0)
  const share = (p: RingPart) => (total === 0 ? 0 : p.value / total)
  return (
    <ChartFrame
      title={title}
      columns={['Part', unit, 'Share']}
      rows={parts.map((p) => [p.label, String(p.value), percent.format(share(p))])}
      active={active}
      setActive={setActive}
    >
      {(size) => <Rings {...{ size, unit, parts, total, share, active, setActive }} />}
    </ChartFrame>
  )
}

function Rings({
  size,
  unit,
  parts,
  total,
  share,
  active,
  setActive,
}: {
  size: Size
  unit: string
  parts: RingPart[]
  total: number
  share: (part: RingPart) => number
  active: Active
  setActive: (active: Active) => void
}) {
  const cx = size.width / 2
  const cy = size.height / 2
  const natural = INNER + parts.length * (THICKNESS + GAP) - GAP
  const scale = Math.max(0, Math.min(cx, cy) - 8) / natural
  const radii = parts.map((_, i) => {
    const inner = (INNER + (parts.length - 1 - i) * (THICKNESS + GAP)) * scale
    return { inner, outer: inner + THICKNESS * scale }
  })
  const part = active ? parts[active.index] : null

  let info = null
  if (active && part) {
    const angle = -TURN / 4 + (TURN * share(part)) / 2
    const middle = (radii[active.index].inner + radii[active.index].outer) / 2
    info = {
      x: cx + Math.sin(angle) * middle,
      y: cy - Math.cos(angle) * middle,
      title: part.label,
      label: percent.format(share(part)),
      value: part.value.toLocaleString(),
      color: part.color,
    }
  }
  return (
    <>
      <svg
        aria-hidden
        width={size.width}
        height={size.height}
        className="absolute inset-0 overflow-visible"
        onPointerLeave={() => setActive(null)}
      >
        <g transform={`translate(${cx},${cy})`}>
          {parts.map((p, i) => (
            <Ring
              key={p.label}
              {...radii[i]}
              color={p.color}
              share={share(p)}
              // The innermost ring starts first.
              order={parts.length - 1 - i}
              active={active?.index === i}
              faded={active !== null && active.index !== i}
              onEnter={() => setActive({ index: i, instant: false })}
            />
          ))}
        </g>
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <Count value={part?.value ?? total} />
        <span className="text-muted-foreground">{part?.label ?? unit}</span>
      </div>
      <ChartTooltip info={info} instant={active?.instant ?? false} size={size} />
    </>
  )
}

function Ring({
  inner,
  outer,
  color,
  share,
  order,
  active,
  faded,
  onEnter,
}: {
  inner: number
  outer: number
  color: string
  share: number
  order: number
  active: boolean
  faded: boolean
  onEnter: () => void
}) {
  const group = useRef<SVGGElement>(null)
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  const pop = useSpring({ stiffness: 400, damping: 25 }, (v) => {
    if (group.current) group.current.style.transform = `scale(${v})`
  })

  // Settles into place once, then sweeps to its share, and from there to every new one.
  useLayoutEffect(() => {
    const node = group.current
    return tween(
      1100,
      (p) => {
        if (!node) return
        node.style.transform = `scale(${0.9 + 0.1 * p})`
        node.style.opacity = String(p)
      },
      order * 80,
    )
  }, [order])
  const first = useRef(true)
  useEffect(() => {
    const start = from.current
    const delay = first.current ? 600 + order * 100 : 0
    const stop = tween(
      1100,
      (p) => {
        first.current = false
        from.current = start + (share - start) * p
        setShown(from.current)
      },
      delay,
    )
    return stop
  }, [share, order])
  const touched = useRef(false)
  useLayoutEffect(() => {
    if (active) {
      if (!touched.current) pop.jump(1)
      touched.current = true
    }
    if (touched.current) pop.set(active ? 1.03 : 1)
  }, [active, pop])

  return (
    <g
      onPointerEnter={onEnter}
      className={cn('cursor-pointer transition-opacity duration-150', faded && 'opacity-35')}
      style={{ filter: active ? `drop-shadow(0 0 12px ${color})` : undefined }}
    >
      <g ref={group}>
        <path d={ringPath(inner, outer, 1)} className="fill-border" />
        <path d={ringPath(inner, outer, shown)} fill={color} />
      </g>
    </g>
  )
}

/** A number that counts up or down to its new value. */
function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = from.current
    if (start === value) return
    return tween(600, (p) => {
      from.current = start + (value - start) * p
      setShown(from.current)
    })
  }, [value])
  return <span className="text-2xl font-bold tabular-nums">{Math.round(shown).toLocaleString()}</span>
}
