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
