/** `YYYY-MM-DD` in the user's time zone. */
export function dayKey(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/**
 * A milestone's due day. GitHub sends midnight UTC and means that calendar day, so
 * reading it as a local time would show the day before west of Greenwich.
 */
export const dueKey = (dueOn: string) => dueOn.slice(0, 10)

/** Local midnight of a `YYYY-MM-DD` key. */
export const keyToDate = (key: string) => new Date(`${key}T00:00:00`)

export const dueDate = (dueOn: string) => keyToDate(dueKey(dueOn)).toLocaleDateString()

export const addDays = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)

/** The days of whole weeks, from Sunday, that cover the month `first` is in. */
export function monthDays(first: Date): Date[] {
  const start = addDays(first, -first.getDay())
  const inMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const weeks = Math.ceil((first.getDay() + inMonth) / 7)
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
}

/** `first` and the six days after it. */
export const weekDays = (first: Date) => Array.from({ length: 7 }, (_, i) => addDays(first, i))

/** The Monday of the week `d` is in. */
export const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7))

/** Whole days from `a` to `b`, both local midnights. Rounded, as some days have 23 or 25 hours. */
export const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000)

/** ISO week number: week 1 is the one with January 4th. */
export function isoWeek(d: Date): number {
  const thursday = addDays(monday(d), 3)
  return 1 + daysBetween(monday(new Date(thursday.getFullYear(), 0, 4)), monday(d)) / 7
}
