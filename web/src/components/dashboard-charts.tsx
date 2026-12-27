import { useMemo, useState } from 'react'

import { ChartBrush, type Range } from '@/components/charts/chart-brush'
import { LineChart } from '@/components/charts/line-chart'
import { RingChart } from '@/components/charts/ring-chart'
import { keyToDate } from '@/lib/calendar'

/** Weeks in view at first; the strip below the chart has them all. */
const IN_VIEW = 12

/** Commits per week. `weeks` has each week's first day, as `YYYY-MM-DD`. */
export function CommitChart({ weeks, counts }: { weeks: string[]; counts: number[] }) {
  const last = weeks.length - 1
  const [range, setRange] = useState<Range>([Math.max(0, last - IN_VIEW + 1), last])
  const points = useMemo(() => weeks.map((w, i) => ({ date: keyToDate(w), value: counts[i] })), [weeks, counts])
  return (
    <div className="flex h-80 flex-col gap-3">
      <LineChart
        title="Commits per week"
        label="Commits"
        dateLabel="Week of"
        points={points}
        range={[points[range[0]].date, points[range[1]].date]}
        color="var(--chart-1)"
      />
      <ChartBrush label="Weeks shown" points={points} range={range} setRange={setRange} color="var(--chart-1)" />
    </div>
  )
}

/** Rings with the issues done, in progress and to do, each out of all issues. */
export function ProgressChart({ done, inProgress, todo }: { done: number; inProgress: number; todo: number }) {
  const parts = [
    { label: 'Done', value: done, color: 'var(--chart-1)' },
    { label: 'In progress', value: inProgress, color: 'var(--chart-3)' },
    { label: 'To do', value: todo, color: 'var(--chart-4)' },
  ]
  return (
    <>
      <div className="mx-auto flex aspect-square w-full max-w-64">
        <RingChart title="Issues by status" unit="Issues" parts={parts} />
      </div>
      <ul className="mt-auto grid grid-cols-3 gap-3 border-t pt-4">
        {parts.map(({ label, value, color }) => (
          <li key={label} className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
              <span className="truncate">{label}</span>
            </span>
            <span className="text-sm font-semibold tabular-nums">{value}</span>
          </li>
        ))}
      </ul>
    </>
  )
}
