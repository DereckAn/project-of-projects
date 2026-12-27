import { useQuery } from '@tanstack/react-query'
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { addDays, addUnits, dayKey, dueDate, dueKey, keyToDate, type Unit, unitStart } from '@/lib/calendar'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, useNow } from './api'

// Match timeline::{Project, Milestone, Release} in crates/core.
type Project = { repo: string; milestones: Milestone[]; releases: Release[] }
type Milestone = {
  title: string
  url: string
  state: 'OPEN' | 'CLOSED'
  createdAt: string
  dueOn: string | null
  closedAt: string | null
  openIssues: number
  closedIssues: number
}
type Release = { tag: string; url: string; publishedAt: string }

/** Unit, label, columns on screen. */
const VIEWS: [Unit, string, number][] = [
  ['week', 'Weeks', 8],
  ['month', 'Months', 6],
  ['quarter', 'Quarters', 6],
]

/** Months only name the year in the first column and in January. */
function unitLabel(unit: Unit, start: Date, isFirst: boolean): string {
  if (unit === 'quarter') return `Q${start.getMonth() / 3 + 1} ${start.getFullYear()}`
  if (unit === 'week') return start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return start.toLocaleDateString(undefined, {
    month: 'short',
    year: isFirst || start.getMonth() === 0 ? 'numeric' : undefined,
  })
}

/** /timeline: milestones and releases of the selected projects on one time axis. */
export default function TimelinePage() {
  const now = useNow(60_000)
  const [unit, setUnit] = useState<Unit>('month')
  /** Units moved from the default window, which has today in the middle. */
  const [offset, setOffset] = useState(0)
  const timeline = useQuery({ queryKey: ['timeline'], queryFn: () => getJson<Project[]>('/api/timeline') })

  const count = VIEWS.find(([u]) => u === unit)![2]
  const first = addUnits(unit, unitStart(unit, new Date(now)), offset - count / 2)
  const columns = Array.from({ length: count }, (_, i) => addUnits(unit, first, i))
  const start = first.getTime()
  const end = addUnits(unit, first, count).getTime()
  /** Where a time falls on the axis, in percent; outside 0–100 when off screen. */
  const at = (time: number) => ((time - start) / (end - start)) * 100

  const all = timeline.data ?? []
  const projects = all.filter((p) => p.milestones.length + p.releases.length > 0)
  const empty = all.filter((p) => !projects.includes(p))

  return (
    <AppShell title="Timeline" actions={<RefreshButton />}>
      <PageHeader title="Timeline" description="Milestones and releases across your selected projects." />
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Zoom" className="flex rounded-xl bg-input p-0.5 [&>button]:rounded-lg">
          {VIEWS.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant="ghost"
              className={cn(value === unit && 'bg-card text-foreground hover:bg-card')}
              aria-pressed={value === unit}
              onClick={() => {
                setUnit(value)
                setOffset(0)
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" aria-label="Earlier" onClick={() => setOffset(offset - count / 2)}>
            <CaretLeftIcon />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setOffset(0)}>
            Today
          </Button>
          <Button variant="outline" size="sm" aria-label="Later" onClick={() => setOffset(offset + count / 2)}>
            <CaretRightIcon />
          </Button>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground sm:ml-auto">
          <Legend swatch="h-2 w-4 rounded-sm bg-sky-400">Milestone</Legend>
          <Legend swatch="h-2 w-4 rounded-sm border border-dashed border-sky-400">No due date</Legend>
          <Legend swatch="h-2 w-4 rounded-sm bg-red-400">Late</Legend>
          <Legend swatch="size-2 rotate-45 bg-emerald-400">Release</Legend>
        </ul>
      </div>

      {timeline.isError && <Notice tone="error">{timeline.error.message}</Notice>}
      {timeline.isPending && <Skeleton className="h-64 rounded-xl" />}
      {timeline.data && projects.length === 0 && (
        <Notice>Your selected projects have no milestones or releases yet.</Notice>
      )}
      {projects.length > 0 && (
        <div className="relative overflow-hidden rounded-2xl bg-card ring-1 ring-border">
          {/* Column lines and today, behind every project. */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            {columns.slice(1).map((c) => (
              <span
                key={c.getTime()}
                className="absolute inset-y-0 w-px bg-foreground/10"
                style={{ left: `${at(c.getTime())}%` }}
              />
            ))}
            {now >= start && now < end && (
              <span className="absolute inset-y-0 w-px bg-primary/60" style={{ left: `${at(now)}%` }} />
            )}
          </div>
          <div className="relative flex border-b bg-muted/40 text-xs text-muted-foreground">
            {columns.map((c, i) => (
              <span
                key={c.getTime()}
                className={cn(
                  'min-w-0 truncate px-1 py-2 text-[10px] sm:px-2 sm:text-xs',
                  now >= c.getTime() && now < addUnits(unit, c, 1).getTime() && 'font-medium text-foreground',
                )}
                style={{ width: `${at(addUnits(unit, c, 1).getTime()) - at(c.getTime())}%` }}
              >
                {unitLabel(unit, c, i === 0)}
              </span>
            ))}
          </div>
          {projects.map((p) => (
            <ProjectLane key={p.repo} project={p} at={at} now={now} />
          ))}
        </div>
      )}
      {empty.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          No milestones or releases: {empty.map((p) => repoName(p.repo)).join(', ')}.
        </p>
      )}
    </AppShell>
  )
}

function Legend({ swatch, children }: { swatch: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className={swatch} />
      {children}
    </li>
  )
}

/** When a milestone's bar ends: due, else closed, else it's still going. */
function endOf(m: Milestone, now: number): number {
  // Through the end of the due day.
  if (m.dueOn) return addDays(keyToDate(dueKey(m.dueOn)), 1).getTime()
  return m.closedAt ? Date.parse(m.closedAt) : now
}

function ProjectLane({ project: p, at, now }: { project: Project; at: (time: number) => number; now: number }) {
  const onScreen = (from: number, to: number) => at(to) > 0 && at(from) < 100
  const milestones = p.milestones.filter((m) => {
    const end = endOf(m, now)
    // Created after its due date: a sliver at the end.
    return onScreen(Math.min(Date.parse(m.createdAt), end), end)
  })
  const releases = p.releases.filter((r) => {
    const time = Date.parse(r.publishedAt)
    return onScreen(time, time)
  })
  const hidden = p.milestones.length - milestones.length

  return (
    <section aria-label={repoName(p.repo)} className="relative border-b py-3 last:border-b-0">
      <h2 className="flex items-center gap-2 px-3 text-sm font-medium">
        <ProjectChip repo={p.repo} className="h-5 w-8 text-[9px]" />
        <a href={`/projects/${p.repo}`} className="min-w-0 truncate hover:underline">
          {repoName(p.repo)}
        </a>
        {hidden > 0 && (
          <span className="shrink-0 text-xs font-normal text-muted-foreground">
            {hidden} {hidden === 1 ? 'milestone' : 'milestones'} outside this period
          </span>
        )}
      </h2>
      {releases.length > 0 && (
        <ul aria-label="Releases" className="relative mt-2 h-4">
          {releases.map((r) => {
            const label = `${r.tag}, released ${new Date(r.publishedAt).toLocaleDateString()}`
            return (
              <li
                key={r.url}
                className="absolute top-0.5 -translate-x-1/2"
                style={{ left: `${at(Date.parse(r.publishedAt))}%` }}
              >
                <a
                  href={r.url}
                  target="_blank"
                  rel="noreferrer"
                  title={label}
                  aria-label={label}
                  className="block size-2.5 rotate-45 bg-emerald-400 ring-2 ring-card outline-none hover:bg-emerald-300 focus-visible:ring-ring"
                />
              </li>
            )
          })}
        </ul>
      )}
      {milestones.length > 0 && (
        <ul aria-label="Milestones" className="mt-2 flex flex-col gap-2">
          {milestones.map((m) => (
            <MilestoneBar key={m.url} m={m} at={at} now={now} />
          ))}
        </ul>
      )}
    </section>
  )
}

function MilestoneBar({ m, at, now }: { m: Milestone; at: (time: number) => number; now: number }) {
  const total = m.openIssues + m.closedIssues
  const percent = total === 0 ? 0 : Math.round((m.closedIssues / total) * 100)
  const late = m.state === 'OPEN' && m.openIssues > 0 && m.dueOn && dueKey(m.dueOn) < dayKey(new Date(now))
  const when =
    m.state === 'CLOSED'
      ? `closed${m.closedAt ? ` ${new Date(m.closedAt).toLocaleDateString()}` : ''}`
      : m.dueOn
        ? `${late ? 'was due' : 'due'} ${dueDate(m.dueOn)}`
        : 'no due date'

  const right = Math.min(at(endOf(m, now)), 100)
  const left = Math.max(Math.min(at(Date.parse(m.createdAt)), right), 0)
  const color = late
    ? { box: 'border-red-400 bg-red-400/20', fill: 'bg-red-400' }
    : { box: 'border-sky-400 bg-sky-400/20', fill: 'bg-sky-400' }

  return (
    <li>
      {/* Its background keeps the column lines from crossing the text. */}
      <p className="ml-3 flex w-fit flex-wrap items-baseline gap-x-2 bg-card text-xs">
        <a href={m.url} target="_blank" rel="noreferrer" className="hover:underline">
          {m.title}
        </a>
        <span className={cn('text-muted-foreground', late && 'text-red-400')}>
          {when}
          {total > 0 && ` · ${percent}% of ${total}`}
        </span>
      </p>
      <div
        aria-hidden
        title={`${m.title}: ${when}`}
        className={cn('relative mt-1 h-2 min-w-1 overflow-hidden rounded-sm border', color.box, !m.dueOn && !m.closedAt && 'border-dashed')}
        // The bar may start at the very right edge; the minimum width then stays on screen.
        style={{ marginLeft: `min(${left}%, calc(100% - 4px))`, width: `${right - left}%` }}
      >
        <div className={cn('h-full opacity-80', color.fill)} style={{ width: `${percent}%` }} />
      </div>
    </li>
  )
}
