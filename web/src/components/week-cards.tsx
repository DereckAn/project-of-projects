import { useState } from 'react'

import { useNow } from '@/api'
import { CardLink, DashboardCard } from '@/components/dashboard-card'
import { EntryList } from '@/components/entry-list'
import { Skeleton } from '@/components/ui/skeleton'
import { dayKey } from '@/lib/calendar'
import { countText, type Entry, entryDay, groupEntries, KINDS } from '@/lib/entries'
import { projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

const range = (week: Date[]) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).formatRange(week[0], week[6])

/** The Dashboard's small timeline: per project, the days of this week with something on them. */
export function WeekTimeline({
  week,
  entries,
  projects,
}: {
  week: Date[]
  entries: Entry[] | undefined
  projects: { repo: string; openIssues: number; closedIssues: number; inProgress: number }[]
}) {
  const keys = week.map(dayKey)
  const today = keys.indexOf(dayKey(new Date(useNow(60_000))))
  return (
    <DashboardCard
      title="This week"
      description={`${range(week)} · what's due, done and in progress`}
      action={<CardLink href="/timeline">Timeline</CardLink>}
    >
      {!entries ? (
        <Skeleton className="h-56 rounded-lg" />
      ) : (
        <div className="flex flex-1 flex-col [--name:5rem] sm:[--name:9rem]">
          <ul className="relative flex flex-1 flex-col">
            {projects.map((p) => (
              <ProjectRow
                key={p.repo}
                project={p}
                entries={entries.filter((e) => e.repo === p.repo)}
                keys={keys}
                today={today}
              />
            ))}
            <li aria-hidden className="pointer-events-none absolute inset-y-0 right-0 left-(--name)">
              <span
                className="absolute inset-y-0 flex w-0 flex-col items-center"
                style={{ left: `${((today + 0.5) / 7) * 100}%` }}
              >
                <span className="size-2 shrink-0 rotate-45 rounded-[2px] bg-primary" />
                <span className="w-px flex-1 bg-primary" />
              </span>
            </li>
          </ul>
          <ol className="mt-2 ml-(--name) grid grid-cols-7 text-center text-xs text-muted-foreground">
            {week.map((d, i) => (
              <li
                key={keys[i]}
                aria-current={i === today ? 'date' : undefined}
                className={cn(i === today && 'font-semibold text-foreground')}
              >
                <span className="max-sm:hidden">{d.toLocaleDateString(undefined, { weekday: 'short' })} </span>
                {d.getDate()}
              </li>
            ))}
          </ol>
        </div>
      )}
    </DashboardCard>
  )
}

function ProjectRow({
  project: p,
  entries,
  keys,
  today,
}: {
  project: { repo: string; openIssues: number; closedIssues: number; inProgress: number }
  entries: Entry[]
  keys: string[]
  today: number
}) {
  // The server also sends the day before and after the week.
  const inWeek = entries.filter((e) => keys.includes(entryDay(e)))
  const days = inWeek.map((e) => keys.indexOf(entryDay(e)))
  if (p.inProgress > 0) days.push(today)
  const first = Math.min(...days)
  const last = Math.max(...days)
  const text = [p.inProgress > 0 && `${p.inProgress} in progress`, countText(inWeek)].filter(Boolean).join(' · ')
  const total = p.openIssues + p.closedIssues
  const percent = total > 0 ? `${Math.round((p.closedIssues / total) * 100)}%` : null
  // A bar of one day has no room for text: it goes beside it, where there's more space.
  const short = first === last
  const beside = short && (first > 3 ? { right: `${((7 - first) / 7) * 100}%` } : { left: `${((last + 1) / 7) * 100}%` })

  return (
    <li className="flex min-h-14 flex-1 items-center">
      <a
        href={`/projects/${p.repo}`}
        className="w-(--name) shrink-0 truncate pr-3 text-sm text-muted-foreground hover:text-foreground"
      >
        {repoName(p.repo)}
      </a>
      <div className="relative h-8 flex-1 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-border">
        {days.length > 0 && (
          <a
            href={`/projects/${p.repo}?tab=activity`}
            title={`${repoName(p.repo)}: ${text}${percent ? `\n${percent} of all issues done` : ''}`}
            className={cn(
              'absolute inset-y-0 flex items-center justify-between gap-2 rounded-full px-3 text-xs hover:brightness-125',
              projectColor(p.repo).chip,
              'text-foreground',
              short && 'justify-center px-0',
            )}
            style={{ left: `${(first / 7) * 100}%`, width: `${((last - first + 1) / 7) * 100}%` }}
          >
            {!short && <span className="truncate font-medium">{text}</span>}
            <span className="font-semibold tabular-nums">{percent}</span>
          </a>
        )}
        {beside && (
          <span
            className="absolute top-1/2 mx-1 max-w-[55%] -translate-y-1/2 truncate bg-card px-1 text-xs font-medium text-muted-foreground"
            style={beside}
          >
            {text}
          </span>
        )}
      </div>
    </li>
  )
}

/** The Dashboard's week calendar: pick a day to see what's on it. */
export function WeekCalendar({ week, entries }: { week: Date[]; entries: Entry[] | undefined }) {
  const today = dayKey(new Date(useNow(60_000)))
  const [selected, setSelected] = useState(today)
  // The chosen day is in an earlier week when the page stays open past Sunday.
  const day = week.find((d) => dayKey(d) === selected) ?? week.find((d) => dayKey(d) === today)!
  const byDay = groupEntries(entries ?? [])
  const list = byDay.get(dayKey(day)) ?? []

  return (
    <DashboardCard title="Day by day" description={range(week)} action={<CardLink href="/calendar">Calendar</CardLink>}>
      <div role="group" aria-label="Day" className="mb-4 grid grid-cols-7 gap-1">
        {week.map((d) => {
          const key = dayKey(d)
          const has = byDay.get(key) ?? []
          return (
            <button
              key={key}
              type="button"
              aria-pressed={d === day}
              aria-current={key === today ? 'date' : undefined}
              aria-label={`${d.toLocaleDateString(undefined, { dateStyle: 'full' })}, ${has.length} ${has.length === 1 ? 'entry' : 'entries'}`}
              onClick={() => setSelected(key)}
              className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-[color-mix(in_oklab,var(--card),var(--brand)_18%)]"
            >
              <span className="text-[10px] leading-[10px] text-muted-foreground">
                {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
              </span>
              <span
                className={cn(
                  'flex size-6 items-center justify-center rounded-full tabular-nums',
                  key === today && 'bg-primary font-semibold text-primary-foreground',
                )}
              >
                {d.getDate()}
              </span>
              {/* One dot per kind. */}
              <span className="flex h-1 gap-0.5">
                {KINDS.filter((k) => has.some((e) => e.kind === k.kind)).map((k) => (
                  <span key={k.kind} className={cn('size-1 rounded-full', k.dot)} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
      <h3 className="mb-3 text-sm font-medium" aria-live="polite">
        {day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
        <span className="ml-2 text-xs font-normal text-muted-foreground">
          {!entries ? 'Loading…' : list.length === 0 ? 'Nothing on this day' : `${list.length} ${list.length === 1 ? 'entry' : 'entries'}`}
        </span>
      </h3>
      {/* As tall as the card beside it allows; a busy day scrolls. */}
      <div
        key={dayKey(day)}
        className="-mr-3 flex max-h-80 min-h-0 flex-col gap-5 overflow-y-auto pr-3 [scrollbar-width:thin] xl:max-h-none xl:flex-[1_1_0]"
      >
        <EntryList entries={list} />
      </div>
    </DashboardCard>
  )
}
