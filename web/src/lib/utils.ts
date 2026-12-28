import { formatDay } from '@/lib/calendar'

export { cn } from "cn"

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

/** "just now", "2 minutes ago", "3 hours ago", "yesterday": how long before `now` (both in ms). */
export function timeAgo(then: number, now: number): string {
  const secs = Math.max(0, Math.round((now - then) / 1000))
  if (secs < 45) return 'just now'
  if (secs < 3600) return relative.format(-Math.round(secs / 60), 'minute')
  if (secs < 86_400) return relative.format(-Math.round(secs / 3600), 'hour')
  return relative.format(-Math.round(secs / 86_400), 'day')
}

/** `items` under a label per local day, both in the order they come. */
export function groupByDay<T>(items: T[], dateOf: (item: T) => string): [string, T[]][] {
  const byDay = new Map<string, T[]>()
  for (const item of items) {
    const day = formatDay(dateOf(item), { dateStyle: 'full' })
    byDay.set(day, [...(byDay.get(day) ?? []), item])
  }
  return [...byDay]
}

/** "512B", "1.8 kB", "24 MB": decimal units, as Finder shows them. */
export function fileSize(bytes: number): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte']
  let i = 0
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000
    i++
  }
  return new Intl.NumberFormat(undefined, {
    style: 'unit',
    unit: units[i],
    unitDisplay: i === 0 ? 'narrow' : 'short',
    maximumFractionDigits: bytes < 10 ? 1 : 0,
  }).format(bytes)
}

/** The values of a comma-separated input, without blanks. */
export const splitList = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

/** Adds files to a list. One chosen again replaces the earlier one with its name. */
export const mergeFiles = (old: File[], added: File[]) => [
  ...old.filter((f) => !added.some((a) => a.name === f.name)),
  ...added,
]
