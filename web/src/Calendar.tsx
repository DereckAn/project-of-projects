import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'

import { AppShell, Notice, PageHeader, RefreshButton } from '@/components/app-shell'
import { EntryList } from '@/components/entry-list'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { addDays, dayKey, keyToDate, monthDays, weekDays } from '@/lib/calendar'
import { countText, type Entry, entryLink, groupEntries, kindOf, useEntries } from '@/lib/entries'
import { projectCode, projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { useNow } from './api'

const entryTip = (e: Entry) => `${e.title}\n${kindOf(e).label} · ${repoName(e.repo)}${e.number === null ? '' : ` #${e.number}`}`

/** Lines that fit in a day's cell, "+2 more" included. */
const IN_CELL = 3
/** The entries a cell shows; the rest are counted in its last line. */
const shownIn = (entries: Entry[]) => (entries.length > IN_CELL ? entries.slice(0, IN_CELL - 1) : entries)

const VIEWS = ['month', 'week'] as const
type View = (typeof VIEWS)[number]

const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)

/** The days on screen when `view` shows `day`: whole weeks, from Sunday. */
function daysOf(view: View, day: Date): Date[] {
  if (view === 'month') return monthDays(monthStart(day))
  return weekDays(addDays(day, -day.getDay()))
}

function periodLabel(view: View, days: Date[], shown: Date): string {
  if (view === 'month') return shown.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return format.formatRange(days[0], days[6])
}

/** /calendar: what's due and what was released, merged or closed in the selected projects. */
export default function CalendarPage() {
  const [view, setView] = useState<View>('month')
  /** A day in the month or week on screen. */
  const [shown, setShown] = useState(() => new Date())
  const [selected, setSelected] = useState(() => dayKey(new Date()))
  const days = daysOf(view, shown)
  const entries = useEntries(days)
  const byDay = groupEntries(entries.data ?? [])
  const outside = (d: Date) => view === 'month' && d.getMonth() !== shown.getMonth()
  const inPeriod = days.filter((d) => !outside(d)).flatMap((d) => byDay.get(dayKey(d)) ?? [])
  const today = dayKey(new Date(useNow(60_000)))

  /** Shows the period of `day` and that day's detail. */
  function show(day: Date) {
    setShown(day)
    setSelected(dayKey(day))
  }
  const move = (by: number) =>
    show(view === 'week' ? addDays(shown, by * 7) : new Date(shown.getFullYear(), shown.getMonth() + by, 1))
  const dayProps = (d: Date) => {
    const key = dayKey(d)
    return {
      day: d,
      entries: byDay.get(key) ?? [],
      today: key === today,
      selected: key === selected,
      onSelect: () => setSelected(key),
    }
  }

  return (
    <AppShell title="Calendar" actions={<RefreshButton />}>
      <PageHeader
        title="Calendar"
        description={
          entries.isPending
            ? 'Loading…'
            : entries.isError
              ? "What's due and what shipped in your selected projects"
              : countText(inPeriod) || `Nothing this ${view}`
        }
      />
      {entries.isError && (
        <div className="mb-4">
          <Notice tone="error">{entries.error.message}</Notice>
        </div>
      )}
      {/* Side by side, both fit the window: 12.625rem is what's above and below them. */}
      <div className="grid grid-cols-1 items-start gap-4 xl:h-[calc(100svh-12.625rem)] xl:min-h-[43rem] xl:grid-cols-[minmax(0,1fr)_20rem] xl:grid-rows-[minmax(0,1fr)]">
        <section
          aria-label={view === 'month' ? 'Month' : 'Week'}
          className="flex min-w-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border xl:h-full"
        >
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" aria-label={`Previous ${view}`} onClick={() => move(-1)}>
                <CaretLeftIcon />
              </Button>
              <Button variant="outline" size="icon-sm" aria-label={`Next ${view}`} onClick={() => move(1)}>
                <CaretRightIcon />
              </Button>
            </div>
            <h2 className="text-[14px] leading-[22px] font-semibold" aria-live="polite">
              {periodLabel(view, days, shown)}
            </h2>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="outline" className="border-border bg-transparent" onClick={() => show(new Date())}>
                Today
              </Button>
              <Segmented
                label="View"
                options={VIEWS}
                value={view}
                onChange={(v) => {
                  setView(v)
                  setShown(keyToDate(selected))
                }}
              />
            </div>
          </div>
          {view === 'month' ? (
            <>
              <div
                aria-hidden
                className="grid grid-cols-7 border-b text-xs leading-7 font-medium text-muted-foreground *:px-2"
              >
                {days.slice(0, 7).map((d) => (
                  <span key={d.getDay()}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                ))}
              </div>
              <div
                className={cn(
                  'grid grid-cols-7 gap-px bg-border xl:min-h-0 xl:flex-1 xl:auto-rows-fr',
                  entries.isPending && 'animate-pulse',
                )}
              >
                {days.map((d) => (
                  <DayCell key={dayKey(d)} {...dayProps(d)} outside={outside(d)} />
                ))}
              </div>
            </>
          ) : (
            <Week key={dayKey(days[0])} pending={entries.isPending}>
              {days.map((d) => (
                <DayColumn key={dayKey(d)} {...dayProps(d)} />
              ))}
            </Week>
          )}
        </section>
        <DayDetail day={keyToDate(selected)} entries={byDay.get(selected) ?? []} loading={entries.isPending} />
      </div>
    </AppShell>
  )
}

type DayProps = { day: Date; entries: Entry[]; today: boolean; selected: boolean; onSelect: () => void }

const SELECTED = 'bg-[color-mix(in_oklab,var(--card),var(--brand)_18%)]'

/** Chooses the day. Its `after` covers the whole cell or header, so links go above it. */
function DayButton({
  day,
  entries,
  today,
  selected,
  onSelect,
  children,
}: DayProps & { children?: React.ReactNode }) {
  const label = day.toLocaleDateString(undefined, { dateStyle: 'full' })
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      aria-label={`${label}, ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`}
      onClick={onSelect}
      className="flex items-center gap-1.5 text-xs outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
    >
      {children}
      <span
        className={cn(
          'flex size-6 items-center justify-center rounded-full tabular-nums',
          today && 'bg-primary font-semibold text-primary-foreground',
        )}
      >
        {day.getDate()}
      </span>
    </button>
  )
}

function KindIcon({ entry }: { entry: Entry }) {
  const { icon: Icon, text } = kindOf(entry)
  // Open issues are a ring, as on the Timeline.
  return <Icon weight={entry.kind === 'issue-due' ? 'bold' : 'fill'} className={cn('size-3 shrink-0', text)} />
}

function DayCell({ outside, ...props }: DayProps & { outside: boolean }) {
  const { entries, selected } = props
  const more = entries.length - shownIn(entries).length
  return (
    <div
      className={cn(
        'relative flex h-16 min-w-0 flex-col gap-0.5 p-1.5 sm:h-28 xl:h-auto xl:min-h-0 xl:overflow-hidden',
        selected ? SELECTED : 'bg-card hover:bg-muted',
        outside && 'text-muted-foreground/60',
      )}
    >
      <DayButton {...props} />
      {/* Dots on phones, titles where they fit. */}
      <span className="flex flex-wrap items-center gap-1 px-1 sm:hidden">
        {shownIn(entries).map((e) => (
          <span key={e.kind + e.url} className={cn('size-1.5 rounded-full', kindOf(e).dot)} />
        ))}
        {more > 0 && <span className="text-[10px] leading-none text-muted-foreground">+{more}</span>}
      </span>
      <ul className="hidden flex-col gap-px text-xs font-medium sm:flex">
        {shownIn(entries).map((e) => (
          <li key={e.kind + e.url} className="relative">
            <a
              {...entryLink(e)}
              title={entryTip(e)}
              className={cn(
                'flex h-5 items-center gap-1 rounded-lg px-1.5 outline-none hover:brightness-125 focus-visible:ring-2 focus-visible:ring-ring',
                projectColor(e.repo).chip,
                outside ? 'text-foreground/60' : 'text-foreground',
              )}
            >
              <KindIcon entry={e} />
              <span className="truncate">{e.title}</span>
            </a>
          </li>
        ))}
        {more > 0 && <li className="px-1.5 leading-5 text-muted-foreground">+{more} more</li>}
      </ul>
    </div>
  )
}

/** Seven columns that scroll sideways on phones, starting at the chosen day. */
function Week({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    const column = el?.querySelector<HTMLElement>('[data-selected=true]')
    if (el && column) el.scrollLeft = column.offsetLeft
  }, [])
  return (
    <div
      ref={scroller}
      className={cn(
        'relative max-h-[32rem] min-h-80 overflow-auto [scrollbar-width:thin] xl:max-h-none xl:min-h-0 xl:flex-1',
        pending && 'animate-pulse',
      )}
    >
      <div className="grid min-h-full min-w-3xl grid-cols-7 divide-x">{children}</div>
    </div>
  )
}

function DayColumn(props: DayProps) {
  const { day, entries, selected } = props
  return (
    <section
      aria-label={day.toLocaleDateString(undefined, { dateStyle: 'full' })}
      data-selected={selected}
      className={cn('min-w-0', selected && SELECTED)}
    >
      <header
        className={cn(
          'sticky top-0 z-10 flex h-[45px] items-center border-b px-3',
          selected ? SELECTED : 'bg-card hover:bg-muted',
        )}
      >
        <DayButton {...props}>
          <span className="font-medium text-muted-foreground">
            {day.toLocaleDateString(undefined, { weekday: 'short' })}
          </span>
        </DayButton>
      </header>
      <ul className="flex flex-col gap-1.5 p-1.5">
        {entries.map((e) => (
          <li key={e.kind + e.url}>
            <a
              {...entryLink(e)}
              title={entryTip(e)}
              className={cn(
                'flex flex-col gap-1 rounded-[14px] border border-transparent p-2 text-xs outline-none hover:brightness-125 focus-visible:ring-2 focus-visible:ring-ring',
                projectColor(e.repo).chip,
                'text-foreground',
              )}
            >
              <span className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                <KindIcon entry={e} />
                <span className="truncate">
                  {projectCode(e.repo)}
                  {e.number !== null && ` #${e.number}`}
                </span>
              </span>
              <span className="line-clamp-2 font-medium break-words">{e.title}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DayDetail({ day, entries, loading }: { day: Date; entries: Entry[]; loading: boolean }) {
  return (
    <aside
      aria-label="Day"
      className="flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border xl:max-h-full"
    >
      <header className="px-5 pt-5 pb-4">
        <h2 className="text-[14px] leading-[22px] font-semibold">
          {day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
        </h2>
        <p className="text-xs text-muted-foreground">
          {loading
            ? 'Loading…'
            : entries.length === 0
              ? 'Nothing on this day'
              : `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`}
        </p>
      </header>
      {/* A new day starts at the top. */}
      <div key={day.getTime()} className="flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pb-5 empty:hidden">
        <EntryList entries={entries} />
      </div>
    </aside>
  )
}
