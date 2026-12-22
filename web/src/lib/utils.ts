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
