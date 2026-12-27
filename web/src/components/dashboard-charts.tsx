import { useMemo, useState } from 'react'

import { CartesianGrid, type ChartConfig, ChartContainer, ChartTooltip, XAxis, YAxis } from '@/components/charts/chart'
import { ChartBrush } from '@/components/charts/chart-brush'
import { Line, LineChart } from '@/components/charts/line-chart'
import { RingChart } from '@/components/charts/ring-chart'
import { keyToDate } from '@/lib/calendar'
import { cn } from '@/lib/utils'

const COMMITS = { commits: { label: 'Commits', color: 'var(--chart-1)' } } satisfies ChartConfig

/** Weeks in view at first; the strip below the chart has them all. */
const IN_VIEW = 12

/** Commits per week. `weeks` has each week's first day, as `YYYY-MM-DD`. */
export function CommitChart({ weeks, counts }: { weeks: string[]; counts: number[] }) {
  const [range, setRange] = useState<[Date, Date]>()
  const data = useMemo(() => weeks.map((w, i) => ({ date: keyToDate(w), commits: counts[i] })), [weeks, counts])
  if (data.length === 0) return null
  const shown = range ?? [data[Math.max(data.length - IN_VIEW, 0)].date, data[data.length - 1].date]
  return (
    <ChartContainer config={COMMITS} title="Commits per week" aspect="auto" className="h-80">
      <LineChart data={data} xDomain={shown} xLabel="Week of">
        <CartesianGrid />
        <YAxis tickFormatter={(n) => (Number.isInteger(n) ? n.toLocaleString() : '')} />
        <XAxis />
        {/* This curve never goes below zero, and the newest week stays fully visible. */}
        <Line dataKey="commits" curve="monotone" fadeEdges={false} />
        <ChartTooltip />
      </LineChart>
      <ChartBrush data={data} dataKeys={['commits']} range={shown} onRangeChange={setRange} label="Weeks shown" />
    </ChartContainer>
  )
}

const PROGRESS = {
  done: { label: 'Done', color: 'var(--chart-1)' },
  inProgress: { label: 'In progress', color: 'var(--chart-3)' },
  todo: { label: 'To do', color: 'var(--chart-2)' },
} satisfies ChartConfig

/** Rings with the issues done, in progress and to do, each out of all issues. */
export function ProgressChart({ done, inProgress, todo }: { done: number; inProgress: number; todo: number }) {
  const total = done + inProgress + todo
  const parts = [
    { key: 'done', count: done, dot: 'bg-chart-1' },
    { key: 'inProgress', count: inProgress, dot: 'bg-chart-3' },
    { key: 'todo', count: todo, dot: 'bg-chart-2' },
  ] as const
  // The first row is the innermost ring.
  const data = parts.toReversed().map(({ key, count }) => ({ name: key, value: count, max: Math.max(total, 1) }))
  return (
    <>
      <ChartContainer config={PROGRESS} title="Issues by status" aspect="square" className="mx-auto max-w-64">
        <RingChart data={data} centerLabel="Issues" tableHeaders={['Status', 'Issues', 'All issues', 'Share']} />
      </ChartContainer>
      <ul className="mt-auto grid grid-cols-3 gap-3 border-t pt-4">
        {parts.map(({ key, count, dot }) => (
          <li key={key} className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-2 shrink-0 rounded-full', dot)} />
              <span className="truncate">{PROGRESS[key].label}</span>
            </span>
            <span className="text-sm font-semibold tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    </>
  )
}
