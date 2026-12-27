import { useQuery } from '@tanstack/react-query'
import { CaretLeftIcon, CaretRightIcon, FlagIcon, GitMergeIcon, TagIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { addDays, dayKey, dueKey, keyToDate, monthDays } from '@/lib/calendar'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, useNow } from './api'

// Matches calendar::Entry in crates/core.
type Entry = {
  kind: 'due' | 'release' | 'merged'
  repo: string
  number: number | null
  title: string
  url: string
  at: string
}

const KINDS = [
  { kind: 'due', label: 'Milestones due', icon: FlagIcon, dot: 'bg-amber-400', text: 'text-amber-400' },
  { kind: 'release', label: 'Releases', icon: TagIcon, dot: 'bg-emerald-400', text: 'text-emerald-400' },
  { kind: 'merged', label: 'Merged pull requests', icon: GitMergeIcon, dot: 'bg-violet-400', text: 'text-violet-400' },
] as const
const dotOf = (e: Entry) => KINDS.find((k) => k.kind === e.kind)!.dot

/** Entries that fit in a day's cell. */
const IN_CELL = 3

const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)

/** /calendar: milestones due, releases and merged PRs of the selected projects. */
export default function CalendarPage() {
  const [month, setMonth] = useState(() => monthStart(new Date()))
  const [selected, setSelected] = useState(() => dayKey(new Date()))
  const days = monthDays(month)
  // A day more on each side: due dates are in UTC, days on the page are local.
  const from = addDays(days[0], -1).toISOString()
  const to = addDays(days[days.length - 1], 2).toISOString()
  const entries = useQuery({
    queryKey: ['calendar', from],
    queryFn: () => getJson<Entry[]>(`/api/calendar?from=${from}&to=${to}`),
  })

  const byDay = new Map<string, Entry[]>()
  for (const e of entries.data ?? []) {
    const key = e.kind === 'due' ? dueKey(e.at) : dayKey(new Date(e.at))
    byDay.set(key, [...(byDay.get(key) ?? []), e])
  }
  const thisMonth = days.filter((d) => d.getMonth() === month.getMonth()).flatMap((d) => byDay.get(dayKey(d)) ?? [])
  const today = dayKey(new Date(useNow(60_000)))

  /** Shows the month of `day` and that day's detail. */
  function show(day: Date) {
    setMonth(monthStart(day))
    setSelected(dayKey(day))
  }
  const changeMonth = (by: number) => show(new Date(month.getFullYear(), month.getMonth() + by, 1))

  return (
    <AppShell title="Calendar" actions={<RefreshButton />}>
      <PageHeader title="Calendar" description="What's due and what shipped in your selected projects." />
      {entries.isError && (
        <div className="mb-4">
          <Notice tone="error">{entries.error.message}</Notice>
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Month" className="rounded-2xl bg-panel p-1 ring-1 ring-border">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 pt-1 pb-3">
            <h2 className="text-sm font-semibold" aria-live="polite">
              {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </h2>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" aria-label="Previous month" onClick={() => changeMonth(-1)}>
                <CaretLeftIcon />
              </Button>
              <Button variant="outline" size="sm" onClick={() => show(new Date())}>
                Today
              </Button>
              <Button variant="outline" size="sm" aria-label="Next month" onClick={() => changeMonth(1)}>
                <CaretRightIcon />
              </Button>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground sm:ml-auto">
              {KINDS.map(({ kind, label, dot }) => (
                <li key={kind} className="flex items-center gap-1.5">
                  <span className={cn('size-2 rounded-full', dot)} />
                  {label}
                  {entries.data && (
                    <span className="tabular-nums">{thisMonth.filter((e) => e.kind === kind).length}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div aria-hidden className="grid grid-cols-7 pb-1 text-center text-xs text-muted-foreground">
            {days.slice(0, 7).map((d) => (
              <span key={d.getDay()}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
            ))}
          </div>
          <div
            className={cn(
              'grid grid-cols-7 gap-px overflow-hidden rounded-lg bg-foreground/10 ring-1 ring-border',
              entries.isPending && 'animate-pulse',
            )}
          >
            {days.map((d) => {
              const key = dayKey(d)
              return (
                <DayCell
                  key={key}
                  day={d}
                  entries={byDay.get(key) ?? []}
                  outside={d.getMonth() !== month.getMonth()}
                  today={key === today}
                  selected={key === selected}
                  onSelect={() => setSelected(key)}
                />
              )
            })}
          </div>
        </section>
        <DayDetail day={keyToDate(selected)} entries={byDay.get(selected) ?? []} loading={entries.isPending} />
      </div>
    </AppShell>
  )
}

function DayCell({
  day,
  entries,
  outside,
  today,
  selected,
  onSelect,
}: {
  day: Date
  entries: Entry[]
  outside: boolean
  today: boolean
  selected: boolean
  onSelect: () => void
}) {
  const label = day.toLocaleDateString(undefined, { dateStyle: 'full' })
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      aria-label={`${label}, ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`}
      onClick={onSelect}
      className={cn(
        'flex h-16 min-w-0 flex-col items-stretch gap-1 bg-card p-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-muted sm:h-28',
        outside && 'text-muted-foreground/60',
      )}
    >
      <span
        className={cn(
          'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
          today && 'bg-primary font-semibold text-primary-foreground',
        )}
      >
        {day.getDate()}
      </span>
      {/* Dots on phones, titles where they fit. */}
      <span className="flex flex-wrap items-center gap-1 px-1 sm:hidden">
        {entries.slice(0, IN_CELL).map((e) => (
          <span key={e.kind + e.url} className={cn('size-1.5 rounded-full', dotOf(e))} />
        ))}
        {entries.length > IN_CELL && (
          <span className="text-[10px] leading-none text-muted-foreground">+{entries.length - IN_CELL}</span>
        )}
      </span>
      <span className="hidden flex-col gap-0.5 text-[11px] leading-4 sm:flex">
        {entries.slice(0, IN_CELL).map((e) => (
          <span key={e.kind + e.url} className="flex items-center gap-1.5">
            <span className={cn('size-1.5 shrink-0 rounded-full', dotOf(e))} />
            <span className="truncate">{e.title}</span>
          </span>
        ))}
        {entries.length > IN_CELL && (
          <span className="pl-3 text-muted-foreground">+{entries.length - IN_CELL} more</span>
        )}
      </span>
    </button>
  )
}

function DayDetail({ day, entries, loading }: { day: Date; entries: Entry[]; loading: boolean }) {
  return (
    <aside aria-label="Day" className="rounded-2xl bg-card p-5 ring-1 ring-border xl:sticky xl:top-18">
      <h2 className="font-semibold">{day.toLocaleDateString(undefined, { dateStyle: 'full' })}</h2>
      {entries.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {loading ? 'Loading…' : 'Nothing due, released or merged.'}
        </p>
      )}
      {KINDS.map(({ kind, label, icon: Icon, text }) => {
        const list = entries.filter((e) => e.kind === kind)
        if (list.length === 0) return null
        return (
          <section key={kind} className="mt-5">
            <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Icon className={cn('size-3.5', text)} /> {label}
              <span className="tabular-nums">{list.length}</span>
            </h3>
            <ul className="flex flex-col gap-3">
              {list.map((e) => (
                <li key={e.url} className="flex gap-2.5 text-sm">
                  <ProjectChip repo={e.repo} className="h-5 w-8 text-[9px]" />
                  <div className="min-w-0">
                    <a href={e.url} target="_blank" rel="noreferrer" className="break-words hover:underline">
                      {e.title}
                    </a>
                    <p className="text-xs text-muted-foreground">
                      {repoName(e.repo)}
                      {e.number !== null && ` #${e.number}`}
                      {kind !== 'due' && ` · ${new Date(e.at).toLocaleTimeString(undefined, { timeStyle: 'short' })}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </aside>
  )
}
