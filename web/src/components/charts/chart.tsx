// From Baby UI (https://baby-ui.nexonauts.com, Apache-2.0, see LICENSE), reduced to what these charts use.

import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

import { useSpring } from './motion'
import { type Size, useSize } from './plot'

export type Active = { index: number; instant: boolean } | null

/** What every chart shares: its size, arrow keys, and a table for screen readers. */
export function ChartFrame({
  title,
  columns,
  rows,
  active,
  setActive,
  className,
  children,
}: {
  title: string
  columns: string[]
  /** One per point or ring; the first cell names it. */
  rows: string[][]
  active: Active
  setActive: (active: Active) => void
  className?: string
  children: (size: Size) => ReactNode
}) {
  const { ref, size } = useSize()
  const titleId = useId()

  function onKeyDown(e: KeyboardEvent) {
    const last = rows.length - 1
    const current = active?.index
    const next = {
      ArrowRight: current === undefined ? 0 : Math.min(last, current + 1),
      ArrowDown: current === undefined ? 0 : Math.min(last, current + 1),
      ArrowLeft: current === undefined ? last : Math.max(0, current - 1),
      ArrowUp: current === undefined ? last : Math.max(0, current - 1),
      Home: 0,
      End: last,
    }[e.key]
    if (e.key === 'Escape' && active) setActive(null)
    else if (next !== undefined && last >= 0) setActive({ index: next, instant: true })
    else return
    e.preventDefault()
  }

  return (
    <div
      ref={ref}
      role="figure"
      aria-labelledby={titleId}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => active?.instant && setActive(null)}
      className={cn('relative min-h-0 w-full flex-1 touch-pan-y rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    >
      {size.width > 0 && size.height > 0 && children(size)}
      <table className="sr-only">
        <caption id={titleId}>{title}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, ...cells]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {cells.map((cell, i) => (
                <td key={columns[i + 1]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-live="polite" className="sr-only">
        {active?.instant && rows[active.index]?.join(', ')}
      </div>
    </div>
  )
}

export type TooltipInfo = { x: number; y: number; title: string; label: string; value: string; color: string }

/** The panel beside the active point. It follows on a spring and flips sides near the edge. */
export function ChartTooltip({ info, instant, size }: { info: TooltipInfo | null; instant: boolean; size: Size }) {
  const outer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const state = useRef({ shown: false, flipped: false })
  // Keeps its text while it fades out.
  const [last, setLast] = useState(info)
  if (info && info !== last) setLast(info)

  const left = useSpring({ stiffness: 100, damping: 20 }, (v) => outer.current?.style.setProperty('left', `${v}px`))
  const top = useSpring({ stiffness: 100, damping: 20 }, (v) => outer.current?.style.setProperty('top', `${v}px`))
  const entrance = useSpring({ stiffness: 300, damping: 25 }, (p) => {
    if (!panel.current) return
    const offset = (1 - p) * (state.current.flipped ? 20 : -20)
    panel.current.style.transform = `translateX(${offset}px) scale(${0.85 + 0.15 * p})`
    panel.current.style.opacity = String(Math.min(1, Math.max(0, p)))
  })

  const x = info?.x ?? null
  const y = info?.y ?? 0
  useLayoutEffect(() => {
    if (x === null || !outer.current) {
      state.current.shown = false
      return
    }
    const { offsetWidth: w, offsetHeight: h } = outer.current
    const gap = 16
    const flipped = x + w + gap > size.width
    const toX = flipped ? x - gap - w : x + gap
    const toY = Math.max(gap, Math.min(y - h / 2, size.height - h - gap))
    const { shown, flipped: before } = state.current
    state.current = { shown: true, flipped }
    if (shown && !instant) {
      left.set(toX)
      top.set(toY)
    } else {
      left.jump(toX)
      top.jump(toY)
    }
    if (!shown || flipped !== before) {
      entrance.jump(0)
      entrance.set(1)
    }
  }, [x, y, instant, size.width, size.height, left, top, entrance])

  return (
    <div
      ref={outer}
      aria-hidden
      className={cn('pointer-events-none absolute z-10 transition-opacity duration-100', !info && 'opacity-0')}
    >
      <div ref={panel} className="min-w-32 rounded-lg bg-popover/95 px-3 py-2.5 ring-1 ring-border">
        <p className="mb-2 font-medium">{last?.title}</p>
        <p className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: last?.color }} />
          <span className="flex-1 text-muted-foreground">{last?.label}</span>
          <span className="font-mono font-medium tabular-nums">{last?.value}</span>
        </p>
      </div>
    </div>
  )
}
