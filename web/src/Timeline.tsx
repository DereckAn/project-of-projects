import { useQuery } from '@tanstack/react-query'
import {
  ArrowsInLineVerticalIcon,
  ArrowsOutLineVerticalIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CircleHalfIcon,
  CircleIcon,
  CrosshairIcon,
} from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { addDays, dayKey, daysBetween, dueDate, dueKey, isoWeek, keyToDate, monday } from '@/lib/calendar'
import { issueHref, rememberList } from '@/lib/issue'
import { projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, useNow } from './api'

// Match timeline::{Project, Milestone, Release, Issue} in crates/core.
type Project = {
  repo: string
  milestones: Milestone[]
  releases: Release[]
  issues: Issue[]
  openIssues: number
  closedIssues: number
}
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
type Issue = {
  number: number
  title: string
  status: 'todo' | 'in-progress' | 'done'
  createdAt: string
  closedAt: string | null
  dueOn: string | null
  assignees: { login: string; avatarUrl: string }[]
}

/** Pixels per day. */
const ZOOMS = { week: 40, month: 16, quarter: 6 }
type Zoom = keyof typeof ZOOMS

/** The days on screen: from `first`, a Monday, for `days` days. */
type Axis = { first: Date; days: number; today: Date; zoom: Zoom }

/** Pixels from the axis' start to the start of a day. */
const xOf = (axis: Axis, day: Date) => daysBetween(axis.first, day) * ZOOMS[axis.zoom]

/**
 * Left padding that keeps a bar's text on screen while its start is scrolled away, but
 * leaves `room` pixels at its end. `--x` is how far the axis is scrolled.
 */
const barPadding = (left: number, width: number, gap: number, room: number) =>
  `clamp(${gap}px, var(--x, 0px) - ${left - gap}px, ${Math.max(gap, width - room)}px)`

/** Local midnight of the day a time falls on. */
const dayOf = (time: string) => keyToDate(dayKey(new Date(time)))
const dueDay = (dueOn: string) => keyToDate(dueKey(dueOn))

/** When an issue or milestone ends: closed, else due, else it's still going. */
const endOf = (i: { closedAt: string | null; dueOn: string | null }, today: Date) =>
  i.closedAt ? dayOf(i.closedAt) : i.dueOn ? dueDay(i.dueOn) : today

/** The first and last day of anything in these projects, or null when they are empty. */
function span(projects: Project[], today: Date): [Date, Date] | null {
  const days = projects.flatMap((p) => [
    ...[...p.milestones, ...p.issues].flatMap((i) => [dayOf(i.createdAt), endOf(i, today)]),
    ...p.releases.map((r) => dayOf(r.publishedAt)),
  ])
  if (days.length === 0) return null
  return [days.reduce((a, b) => (a < b ? a : b)), days.reduce((a, b) => (a > b ? a : b))]
}

const monthLabel = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
const issueCount = (n: number) => `${n} ${n === 1 ? 'issue' : 'issues'}`

/** Puts a day a third of the way across the axis. */
function scrollToDay(el: HTMLElement | null, x: number, behavior: ScrollBehavior) {
  if (!el) return
  const left = parseInt(getComputedStyle(el).getPropertyValue('--left'))
  el.scrollTo({ left: x - (el.clientWidth - left) * 0.35, behavior })
}

/** /timeline: the selected projects and their issues on one time axis. */
export default function TimelinePage() {
  const today = keyToDate(dayKey(new Date(useNow(60_000))))
  const [zoom, setZoom] = useState<Zoom>('month')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const scroller = useRef<HTMLDivElement>(null)
  const timeline = useQuery({ queryKey: ['timeline'], queryFn: () => getJson<Project[]>('/api/timeline') })

  const projects = timeline.data ?? []
  const range = span(projects, today)
  // Half a year each way, so there is always something to scroll to.
  const from = addDays(today, -182)
  const to = addDays(today, 182)
  const first = monday(range && range[0] < from ? range[0] : from)
  const end = addDays(monday(range && range[1] > to ? range[1] : to), 7)
  const axis: Axis = { first, days: daysBetween(first, end), today, zoom }

  const expandable = projects.filter((p) => p.issues.length > 0).map((p) => p.repo)
  const allOpen = expandable.length > 0 && expandable.every((repo) => open.has(repo))

  function toggle(repo: string) {
    const next = new Set(open)
    if (!next.delete(repo)) next.add(repo)
    setOpen(next)
  }

  const todayX = xOf(axis, today)
  // Also when the zoom, or older data, moves today along the axis.
  useLayoutEffect(() => scrollToDay(scroller.current, todayX, 'instant'), [todayX, timeline.isSuccess])

  return (
    <AppShell title="Timeline" actions={<RefreshButton />}>
      <PageHeader
        title="Timeline"
        description={
          range
            ? `${projects.length} ${projects.length === 1 ? 'project' : 'projects'} · ${monthLabel(range[0])} – ${monthLabel(range[1])}`
            : 'Your selected projects over time'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              disabled={expandable.length === 0}
              onClick={() => setOpen(new Set(allOpen ? [] : expandable))}
            >
              {allOpen ? <ArrowsInLineVerticalIcon /> : <ArrowsOutLineVerticalIcon />}
              {allOpen ? 'Collapse all' : 'Expand all'}
            </Button>
            <Button variant="outline" className="border-border bg-transparent" onClick={() => scrollToDay(scroller.current, todayX, 'smooth')}>
              <CrosshairIcon />
              Today
            </Button>
            <div role="group" aria-label="Zoom" className="flex rounded-[14px] bg-muted p-0.5">
              {(Object.keys(ZOOMS) as Zoom[]).map((z) => (
                <Button
                  key={z}
                  size="sm"
                  variant="ghost"
                  className={cn('rounded-[10px] px-[9px] capitalize', z === zoom && 'bg-card text-foreground hover:bg-card')}
                  aria-pressed={z === zoom}
                  onClick={() => setZoom(z)}
                >
                  {z}
                </Button>
              ))}
            </div>
          </div>
        }
      />

      {timeline.isError && <Notice tone="error">{timeline.error.message}</Notice>}
      {timeline.isPending && <Skeleton className="h-96 rounded-2xl" />}
      {timeline.data && projects.length === 0 && <Notice>Select a project to see it here.</Notice>}
      {projects.length > 0 && (
        <>
          <section aria-label="Timeline" className="isolate overflow-hidden rounded-2xl border bg-card">
            <div
              ref={scroller}
              onScroll={(e) => e.currentTarget.style.setProperty('--x', `${e.currentTarget.scrollLeft}px`)}
              className="overflow-x-auto [--left:76px] [scrollbar-width:thin] sm:[--left:200px] xl:[--left:248px]"
            >
              <div className="relative" style={{ width: `calc(var(--left) + ${axis.days * ZOOMS[zoom]}px)` }}>
                <Grid zoom={zoom} />
                <Header axis={axis} />
                {projects.map((p) => (
                  <ProjectRows
                    key={p.repo}
                    project={p}
                    axis={axis}
                    open={open.has(p.repo)}
                    onToggle={() => toggle(p.repo)}
                  />
                ))}
                <TodayLine axis={axis} />
              </div>
            </div>
          </section>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <Legend swatch="size-1.5 rotate-45 rounded-[1px] bg-foreground/70">Milestone</Legend>
            <Legend swatch="size-1.5 rotate-45 rounded-[1px] bg-red-400">Late milestone</Legend>
            <Legend swatch="size-1.5 rounded-full bg-emerald-400">Release</Legend>
            <Legend swatch="h-2.5 w-5 rounded-full border border-dashed border-foreground/20">
              Open, no due date
            </Legend>
          </ul>
        </>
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

/** Week lines and shaded weekends, behind every row. */
function Grid({ zoom }: { zoom: Zoom }) {
  const px = ZOOMS[zoom]
  const layers = [`repeating-linear-gradient(to right, var(--border) 0 1px, transparent 1px ${7 * px}px)`]
  if (zoom !== 'quarter') {
    const weekend = 'color-mix(in oklab, var(--muted) 55%, transparent)'
    layers.push(`repeating-linear-gradient(to right, transparent 0 ${5 * px}px, ${weekend} ${5 * px}px ${7 * px}px)`)
  }
  return (
    <div
      aria-hidden
      className="absolute inset-y-0 right-0 left-(--left)"
      style={{ backgroundImage: layers.join(', ') }}
    />
  )
}

/** Months above; days, weeks or week numbers below, depending on the zoom. */
function Header({ axis }: { axis: Axis }) {
  const { first, days, today, zoom } = axis
  const px = ZOOMS[zoom]
  const end = addDays(first, days)
  const months: Date[] = []
  for (let m = first; m < end; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) months.push(m)

  return (
    <div className="relative flex h-[65px] border-b text-xs">
      <div className="sticky left-0 z-20 -mb-px flex w-(--left) shrink-0 items-end border-r border-b bg-card px-3 pb-2">
        <span className="font-medium tracking-[0.04em] text-subtle uppercase max-sm:hidden">Projects</span>
      </div>
      <div className="relative flex-1 bg-card/80">
        <div className="relative h-7 border-b">
          {months.map((m, i) => (
            <div
              key={m.getTime()}
              className="absolute inset-y-0 flex items-center overflow-clip border-l px-2 font-medium whitespace-nowrap"
              style={{ left: xOf(axis, m), width: xOf(axis, months[i + 1] ?? end) - xOf(axis, m) }}
            >
              <span className="sticky left-[calc(var(--left)+8px)]">{monthLabel(m)}</span>
            </div>
          ))}
        </div>
        {zoom === 'week'
          ? Array.from({ length: days }, (_, i) => {
              const day = addDays(first, i)
              const isToday = day.getTime() === today.getTime()
              return (
                <div key={i} className="absolute top-[30px] w-10 text-center" style={{ left: i * px }}>
                  <span className="block text-[10px] leading-[10px] text-muted-foreground">
                    {day.toLocaleDateString(undefined, { weekday: 'narrow' })}
                  </span>
                  <span
                    className={cn(
                      'mx-auto mt-0.5 flex size-5 items-center justify-center rounded-full tabular-nums',
                      i % 7 > 4 && 'text-subtle',
                      isToday && 'bg-primary font-semibold text-primary-foreground',
                    )}
                  >
                    {day.getDate()}
                  </span>
                </div>
              )
            })
          : Array.from({ length: days / 7 }, (_, i) => {
              const week = addDays(first, i * 7)
              return (
                <span
                  key={i}
                  className={cn(
                    'absolute top-7 flex h-9 items-center px-1.5 whitespace-nowrap text-muted-foreground',
                    week <= today && today < addDays(week, 7) && 'font-semibold text-foreground',
                  )}
                  style={{ left: i * 7 * px }}
                >
                  {zoom === 'quarter'
                    ? `W${isoWeek(week)}`
                    : week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                </span>
              )
            })}
      </div>
    </div>
  )
}

/** In the week view the header's circle already says which day is today. */
function TodayLine({ axis }: { axis: Axis }) {
  const week = axis.zoom === 'week'
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute bottom-0 z-10 flex w-0 flex-col items-center',
        week ? 'top-[60px]' : 'top-1',
      )}
      style={{ left: `calc(var(--left) + ${xOf(axis, axis.today) + ZOOMS[axis.zoom] / 2}px)` }}
    >
      {!week && (
        <span className="mb-0.5 rounded-lg bg-primary px-1.5 py-px text-[10px] leading-[15px] font-semibold text-primary-foreground max-sm:invisible">
          Today
        </span>
      )}
      <span className="size-2 shrink-0 rotate-45 rounded-[2px] bg-primary" />
      <span className="w-px flex-1 bg-primary" />
    </div>
  )
}

/** One line of the timeline: a cell that stays on the left, and the axis. */
function Row({ className, cell, children }: { className: string; cell: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={cn('relative flex border-b border-dashed', className)}>
      {/* Covers the row's own line too, or Today would show through its gaps. */}
      <div className="sticky left-0 z-20 -mb-px flex w-(--left) shrink-0 items-center gap-2 border-r border-b border-dashed bg-card pr-2 pl-1.5 [border-right-style:solid] sm:pr-3">
        {cell}
      </div>
      {/* Rows off screen aren't drawn, which keeps scrolling smooth with thousands of issues. */}
      <div className="relative flex-1 [content-visibility:auto]">{children}</div>
    </div>
  )
}

function ProjectRows({
  project: p,
  axis,
  open,
  onToggle,
}: {
  project: Project
  axis: Axis
  open: boolean
  onToggle: () => void
}) {
  const name = repoName(p.repo)
  const range = span([p], axis.today)
  const total = p.openIssues + p.closedIssues
  const percent = total > 0 ? Math.round((p.closedIssues / total) * 100) : null
  const people = [...new Map(p.issues.flatMap((i) => i.assignees).map((a) => [a.login, a])).values()]
  const missing = total - p.issues.length
  const left = range ? xOf(axis, range[0]) : 0
  const width = range ? xOf(axis, range[1]) + ZOOMS[axis.zoom] - left : 0

  return (
    <>
      <Row
        className="h-12"
        cell={
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={p.issues.length === 0}
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`}
              onClick={onToggle}
            >
              {open ? <CaretDownIcon /> : <CaretRightIcon />}
            </Button>
            <ProjectChip
              repo={p.repo}
              className="size-6 rounded-[7px] text-[8.5px] tracking-tight text-foreground/80"
            />
            <a href={`/projects/${p.repo}`} className="truncate text-sm font-medium hover:underline max-sm:sr-only">
              {name}
            </a>
          </>
        }
      >
        {range && (
          <a
            href={`/projects/${p.repo}`}
            aria-label={`${name}, ${percent === null ? 'no issues' : `${percent}% of ${issueCount(total)} done`}`}
            className={cn(
              'absolute top-[7.5px] flex h-8 items-center gap-2 overflow-clip rounded-full pr-3 text-xs hover:brightness-125',
              projectColor(p.repo).chip,
              'text-foreground',
            )}
            style={{ left, width, paddingLeft: barPadding(left, width, 4, 72) }}
          >
            <span className="flex min-w-0 items-center gap-2 **:data-[slot=avatar]:size-[22px]! **:data-[slot=avatar]:ring-transparent!">
              <PeopleAvatars people={people.slice(0, 3)} />
              <span className="truncate font-medium">{name}</span>
            </span>
            {percent !== null && <span className="ml-auto font-semibold tabular-nums">{percent}%</span>}
          </a>
        )}
        <Markers project={p} axis={axis} />
      </Row>
      {open &&
        p.issues.map((i) => (
          <IssueRow
            key={i.number}
            repo={p.repo}
            issue={i}
            axis={axis}
            onOpen={() => rememberList(p.issues.map((j) => issueHref(p.repo, j.number)))}
          />
        ))}
      {open && missing > 0 && (
        <Row className="h-10" cell={null}>
          <a
            href={`https://github.com/${p.repo}/issues?q=is%3Aissue`}
            target="_blank"
            rel="noreferrer"
            className="sticky left-[calc(var(--left)+8px)] inline-flex h-full items-center text-xs text-muted-foreground hover:underline"
          >
            {issueCount(missing)} not shown. See all on GitHub
          </a>
        </Row>
      )}
    </>
  )
}

/** Milestones and releases on their day, at the bottom of a project's bar. */
function Markers({ project: p, axis }: { project: Project; axis: Axis }) {
  const { today } = axis
  const items = [
    ...p.milestones.map((m) => {
      const total = m.openIssues + m.closedIssues
      const late = m.state === 'OPEN' && m.openIssues > 0 && m.dueOn !== null && dueDay(m.dueOn) < today
      const when = m.closedAt
        ? `closed ${new Date(m.closedAt).toLocaleDateString()}`
        : m.dueOn
          ? `${late ? 'was due' : 'due'} ${dueDate(m.dueOn)}`
          : 'no due date'
      return {
        page: 'milestones',
        day: endOf(m, today),
        url: m.url,
        label: `${m.title}: ${when}${total > 0 ? `, ${m.closedIssues} of ${total} done` : ''}`,
        color: late ? 'bg-red-400' : m.state === 'CLOSED' ? 'bg-foreground/70' : 'bg-foreground/25',
      }
    }),
    ...p.releases.map((r) => ({
      page: 'releases',
      day: dayOf(r.publishedAt),
      url: r.url,
      label: `${r.tag}: released ${new Date(r.publishedAt).toLocaleDateString()}`,
      color: 'bg-emerald-400',
    })),
  ]
  // Those of one day would cover each other, so they share a marker.
  const groups = new Map<string, typeof items>()
  for (const i of items) {
    const key = `${i.page} ${i.day.getTime()}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  return [...groups].map(([key, group]) => {
    const { page, day, url, color } = group.find((i) => i.color === 'bg-red-400') ?? group[0]
    const label = group.map((i) => i.label).join('\n')
    return (
      <a
        key={key}
        href={group.length === 1 ? url : `https://github.com/${p.repo}/${page}`}
        target="_blank"
        rel="noreferrer"
        title={label}
        aria-label={label}
        className="group absolute bottom-0 flex size-4 -translate-x-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ left: xOf(axis, day) + ZOOMS[axis.zoom] / 2 }}
      >
        <span
          className={cn(
            'size-1.5 group-hover:scale-150',
            page === 'milestones' ? 'rotate-45 rounded-[1px]' : 'rounded-full',
            color,
          )}
        />
      </a>
    )
  })
}

const STATUS = {
  todo: { label: 'Todo', icon: CircleIcon, className: 'text-muted-foreground' },
  'in-progress': { label: 'In progress', icon: CircleHalfIcon, className: 'text-amber-400' },
  done: { label: 'Done', icon: CheckCircleIcon, className: 'text-emerald-400' },
}

function StatusIcon({ status, className }: { status: Issue['status']; className: string }) {
  const { label, icon: Icon, className: color } = STATUS[status]
  return (
    <Icon weight={status === 'todo' ? 'bold' : 'fill'} className={cn('shrink-0', color, className)} aria-label={label} />
  )
}

function IssueRow({
  repo,
  issue: i,
  axis,
  onOpen,
}: {
  repo: string
  issue: Issue
  axis: Axis
  onOpen: () => void
}) {
  const href = issueHref(repo, i.number)
  const start = dayOf(i.createdAt)
  // Opened after its due date: one day.
  const end = new Date(Math.max(endOf(i, axis.today).getTime(), start.getTime()))
  const left = xOf(axis, start)
  const width = xOf(axis, end) - left + ZOOMS[axis.zoom]
  const inside = width >= 96
  const undated = !i.closedAt && !i.dueOn
  const when = i.closedAt
    ? `closed ${end.toLocaleDateString()}`
    : i.dueOn
      ? `due ${dueDate(i.dueOn)}`
      : 'no due date'

  return (
    <Row
      className="h-10"
      cell={
        <>
          <StatusIcon status={i.status} className="ml-7.5 size-3.5" />
          <span className="font-mono text-xs text-muted-foreground max-sm:hidden">#{i.number}</span>
          <a
            href={href}
            onClick={onOpen}
            className="truncate text-xs text-muted-foreground hover:text-foreground max-sm:sr-only"
          >
            {i.title}
          </a>
        </>
      }
    >
      <a
        href={href}
        onClick={onOpen}
        title={`#${i.number} ${i.title}\nopened ${start.toLocaleDateString()}, ${when}`}
        className="group absolute top-[7.5px] flex h-6 items-center gap-1.5 text-xs font-medium"
        style={{ left }}
      >
        <span
          className={cn(
            'flex h-full shrink-0 items-center gap-1.5 overflow-clip rounded-full group-hover:brightness-125',
            width >= 28 && 'pr-1',
            undated ? 'border border-dashed border-foreground/20' : [projectColor(repo).chip, 'text-foreground'],
          )}
          style={{ width, paddingLeft: width >= 28 ? barPadding(left, width, 6, 36) : undefined }}
        >
          {width >= 28 && (
            <span className="flex min-w-0 items-center gap-1.5">
              <StatusIcon status={i.status} className="size-3" />
              {inside && <span className="truncate">{i.title}</span>}
            </span>
          )}
          {width >= 48 && i.assignees[0] && (
            <PersonAvatar {...i.assignees[0]} className="ml-auto size-4!" />
          )}
        </span>
        {!inside && (
          <span className="max-w-44 truncate text-muted-foreground group-hover:text-foreground">{i.title}</span>
        )}
      </a>
    </Row>
  )
}
