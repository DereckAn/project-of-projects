import { useQuery } from '@tanstack/react-query'
import { CheckCircleIcon, CircleIcon, FlagIcon, GitMergeIcon, TagIcon } from '@phosphor-icons/react'

import { getJson } from '@/api'
import { addDays, dayKey, dueKey } from '@/lib/calendar'
import { linkTo } from '@/lib/issue'

// Matches calendar::Entry in crates/core.
export type Entry = {
  kind: 'due' | 'issue-due' | 'release' | 'merged' | 'closed'
  repo: string
  number: number | null
  title: string
  url: string
  at: string
}

// `one` and `many` go after a count.
export const KINDS = [
  { kind: 'due', label: 'Milestones due', one: 'milestone due', many: 'milestones due', icon: FlagIcon, dot: 'bg-amber-400', text: 'text-amber-400' },
  { kind: 'issue-due', label: 'Issues due', one: 'issue due', many: 'issues due', icon: CircleIcon, dot: 'bg-muted-foreground', text: 'text-muted-foreground' },
  { kind: 'release', label: 'Releases', one: 'release', many: 'releases', icon: TagIcon, dot: 'bg-sky-400', text: 'text-sky-400' },
  { kind: 'merged', label: 'Merged pull requests', one: 'pull request merged', many: 'pull requests merged', icon: GitMergeIcon, dot: 'bg-violet-400', text: 'text-violet-400' },
  { kind: 'closed', label: 'Closed issues', one: 'issue closed', many: 'issues closed', icon: CheckCircleIcon, dot: 'bg-emerald-400', text: 'text-emerald-400' },
] as const

export const kindOf = (e: Entry) => KINDS.find((k) => k.kind === e.kind)!

/** "2 releases · 1 issue closed"; empty without entries. */
export const countText = (entries: Entry[]) =>
  KINDS.map((k) => [entries.filter((e) => e.kind === k.kind).length, k] as const)
    .filter(([n]) => n > 0)
    .map(([n, k]) => `${n} ${n === 1 ? k.one : k.many}`)
    .join(' · ')

/** Due dates are days; everything else happened at a time. */
export const isDay = (e: Entry) => e.kind === 'due' || e.kind === 'issue-due'

/** The key of the day it's on, in the user's time zone. */
export const entryDay = (e: Entry) => (isDay(e) ? dueKey(e.at) : dayKey(new Date(e.at)))

/** A release opens the project's Releases tab; milestones have no page here. */
export const entryLink = (e: Entry) =>
  e.kind === 'release' ? { href: `/projects/${e.repo}?tab=releases` } : linkTo(e.url)

/** What's due and what shipped from the first to the last of `days`. */
export function useEntries(days: Date[]) {
  // A day more on each side: due dates are in UTC, days on the page are local.
  const from = addDays(days[0], -1).toISOString()
  const to = addDays(days[days.length - 1], 2).toISOString()
  return useQuery({
    queryKey: ['calendar', from, to],
    queryFn: () => getJson<Entry[]>(`/api/calendar?from=${from}&to=${to}`),
  })
}

export function groupEntries(entries: Entry[]): Map<string, Entry[]> {
  const byDay = new Map<string, Entry[]>()
  for (const e of entries) byDay.set(entryDay(e), [...(byDay.get(entryDay(e)) ?? []), e])
  return byDay
}
