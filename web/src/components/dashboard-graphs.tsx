import { keyToDate, addDays } from '@/lib/calendar'
import { axisTicks } from '@/lib/graph'
import { cn } from '@/lib/utils'

const RADIUS = 80
const STROKE = 18
/** The angle a round line end adds, plus half of the 2px gap between parts. */
const CAP = (STROKE / 2 + 1) / RADIUS

/** A point on the half circle; `at` goes from 0 (left) to 1 (right). */
function onArc(angle: number): string {
  return `${100 - RADIUS * Math.cos(angle)} ${100 - RADIUS * Math.sin(angle)}`
}

/** Half circle with the share of issues done, in progress and to do. */
export function ProgressGraph({ done, inProgress, todo }: { done: number; inProgress: number; todo: number }) {
  const total = done + inProgress + todo
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)
  const parts = [
    { label: 'Done', count: done, stroke: 'stroke-chart-1', dot: 'bg-chart-1' },
    { label: 'In progress', count: inProgress, stroke: 'stroke-chart-3', dot: 'bg-chart-3' },
    { label: 'To do', count: todo, stroke: 'stroke-chart-2', dot: 'bg-chart-2' },
  ]
  let before = 0
  return (
    <>
      <div className="relative mx-auto w-full max-w-72">
        <svg
          viewBox="0 0 200 110"
          role="img"
          aria-label={`${percent}% of issues done: ${parts.map((p) => `${p.count} ${p.label.toLowerCase()}`).join(', ')}`}
          className="w-full fill-none"
          strokeWidth={STROKE}
          strokeLinecap="round"
        >
          {total === 0 && <path d={`M ${onArc(0)} A ${RADIUS} ${RADIUS} 0 0 1 ${onArc(Math.PI)}`} className="stroke-muted" />}
          {parts.map(({ label, count, stroke }) => {
            const from = (before / (total || 1)) * Math.PI
            before += count
            const to = (before / (total || 1)) * Math.PI
            if (count === 0) return null
            // The ends are inside the part, so its painted length is its real share. A tiny part is a dot.
            const middle = (from + to) / 2
            const start = Math.min(from + CAP, middle)
            const end = Math.max(to - CAP, middle + 0.001)
            return (
              <path key={label} d={`M ${onArc(start)} A ${RADIUS} ${RADIUS} 0 0 1 ${onArc(end)}`} className={stroke}>
                <title>{`${label}: ${count} of ${total}`}</title>
              </path>
            )
          })}
        </svg>
        <div className="absolute inset-x-0 bottom-0 text-center">
          <p className="text-2xl font-semibold tabular-nums">{percent}%</p>
          <p className="text-xs text-muted-foreground">of issues done</p>
        </div>
      </div>
      <ul className="mt-auto grid grid-cols-3 gap-3 border-t pt-4">
        {parts.map(({ label, count, dot }) => (
          <li key={label} className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-2 shrink-0 rounded-full', dot)} /> <span className="truncate">{label}</span>
            </span>
            <span className="text-sm font-semibold tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

const shortDate = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Line of commits per week. `weeks` has each week's first day, as `YYYY-MM-DD`. */
export function CommitGraph({ weeks, counts }: { weeks: string[]; counts: number[] }) {
  const ticks = axisTicks(Math.max(...counts, 0))
  const top = ticks[ticks.length - 1]
  const x = (i: number) => (i / Math.max(weeks.length - 1, 1)) * 100
  const y = (count: number) => 100 - (count / top) * 100
  const points = counts.map((c, i) => `${x(i)},${y(c)}`).join(' ')
  return (
    <figure>
      <div aria-hidden className="relative mt-2 mr-3 mb-7 ml-8 h-50">
        {ticks.map((t) => (
          <div key={t} className="absolute inset-x-0 border-t border-dashed" style={{ top: `${y(t)}%` }}>
            <span className="absolute -top-2 right-full mr-2 text-xs text-muted-foreground tabular-nums">{t}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <polyline
            points={points}
            className="fill-none stroke-chart-1"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {weeks.map((week, i) => {
          const start = keyToDate(week)
          const last = i === weeks.length - 1
          return (
            // The whole column reacts, not just the dot.
            <div
              key={week}
              className="group absolute inset-y-0 -translate-x-1/2"
              style={{ left: `${x(i)}%`, width: `${100 / weeks.length}%` }}
            >
              <span
                className={cn(
                  'absolute inset-y-0 left-1/2 w-px bg-foreground/60 opacity-0 group-hover:opacity-100',
                  last && 'opacity-100',
                )}
              />
              <span
                className="absolute left-1/2 size-2.5 -translate-1/2 rounded-full border-2 border-card bg-chart-1"
                style={{ top: `${y(counts[i])}%` }}
              />
              <span
                className={cn(
                  'absolute top-full left-1/2 mt-2 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground',
                  i % 2 === (weeks.length - 1) % 2 ? '' : 'max-sm:hidden',
                )}
              >
                {shortDate(start)}
              </span>
              <span
                className={cn(
                  'pointer-events-none absolute top-0 z-10 rounded-lg bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap opacity-0 ring-1 ring-border group-hover:opacity-100',
                  i < weeks.length / 2 ? 'left-1/2 ml-2' : 'right-1/2 mr-2',
                )}
              >
                <span className="font-semibold">
                  {counts[i]} {counts[i] === 1 ? 'commit' : 'commits'}
                </span>
                <span className="block text-muted-foreground">
                  {shortDate(start)} – {shortDate(addDays(start, 6))}
                </span>
              </span>
            </div>
          )
        })}
      </div>
      <table className="sr-only">
        <caption>Commits per week</caption>
        <thead>
          <tr>
            <th>Week of</th>
            <th>Commits</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, i) => (
            <tr key={week}>
              <td>{shortDate(keyToDate(week))}</td>
              <td>{counts[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
