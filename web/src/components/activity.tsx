import { useNow } from '@/api'
import { LabelBadge } from '@/components/issue-row'
import { Markdown } from '@/components/markdown'
import { PersonAvatar } from '@/components/person-avatar'
import { formatDateTime } from '@/lib/calendar'
import { closedAs, linkTo } from '@/lib/issue'
import { timeAgo } from '@/lib/utils'

type Person = { login: string; avatarUrl: string }

// Matches issues::{TimelineItem, Event} in crates/core.
export type TimelineItem = { actor: Person | null; createdAt: string } & Event

type Event =
  | { kind: 'comment'; bodyHtml: string; url: string }
  | { kind: 'closed'; stateReason: string | null }
  | { kind: 'reopened' | 'merged' | 'ready' | 'drafted' | 'force-pushed' }
  | { kind: 'labeled' | 'unlabeled'; label: { name: string; color: string } }
  | { kind: 'assigned' | 'unassigned'; assignee: Person | null }
  | { kind: 'milestoned' | 'demilestoned'; milestoneTitle: string }
  | { kind: 'renamed'; previousTitle: string; currentTitle: string }
  | { kind: 'referenced'; source: { kind: string; repo: string; number: number; title: string; url: string } }
  | { kind: 'review-requested'; reviewer: { login: string } | null }
  | { kind: 'reviewed'; state: string; bodyHtml: string; url: string; comments: ReviewComment[] }

type ReviewComment = { path: string; line: number | null; bodyHtml: string; url: string }

/** Comments and events of an issue or pull request, joined by a line; `children` go below. */
export function Activity({ items, children }: { items: TimelineItem[]; children?: React.ReactNode }) {
  const now = useNow(60_000)
  const comments = items.filter((t) => t.kind === 'comment' || t.kind === 'reviewed').length
  return (
    <section aria-label="Activity" className="rounded-2xl border bg-card p-5">
      <header className="mb-4 flex items-center justify-between">
        <h2 className="text-[14px] leading-[22px] font-semibold">Activity</h2>
        {comments > 0 && (
          <span className="text-xs text-muted-foreground">
            {comments} {comments === 1 ? 'comment' : 'comments'}
          </span>
        )}
      </header>
      {items.length === 0 && <p className="text-sm text-muted-foreground">No activity yet.</p>}
      <ol className="relative flex flex-col gap-4 before:absolute before:inset-y-2 before:left-[11px] before:w-px before:bg-border">
        {items.map((t, i) => (
          <li key={i} className="relative">
            <Entry t={t} now={now} />
          </li>
        ))}
      </ol>
      {children}
    </section>
  )
}

function Entry({ t, now }: { t: TimelineItem; now: number }) {
  const actor = t.actor?.login ?? 'someone'
  const time = (
    <time
      dateTime={t.createdAt}
      title={formatDateTime(t.createdAt)}
      className="ml-auto shrink-0 text-subtle"
    >
      {timeAgo(new Date(t.createdAt).getTime(), now)}
    </time>
  )
  const hasCard = t.kind === 'comment' || (t.kind === 'reviewed' && (t.bodyHtml !== '' || t.comments.length > 0))

  if (!hasCard) {
    return (
      <div className="flex items-start gap-3 text-xs">
        <span className="flex size-6 shrink-0 items-center justify-center bg-card">
          <PersonAvatar login={actor} avatarUrl={t.actor?.avatarUrl} className="size-[18px]!" />
        </span>
        <p className="min-w-0 pt-0.5 leading-5 break-words text-muted-foreground">
          <span className="font-medium text-foreground">{actor}</span> {eventText(t)}
        </p>
        <span className="ml-auto shrink-0 pt-1">{time}</span>
      </div>
    )
  }
  return (
    <div className="flex items-start gap-3">
      <PersonAvatar login={actor} avatarUrl={t.actor?.avatarUrl} className="size-6 bg-card" />
      <article className="min-w-0 flex-1 rounded-lg border bg-panel px-3.5 py-2.5">
        <header className="mb-1 flex items-center gap-2 text-xs">
          <span className="min-w-0 break-words text-muted-foreground">
            <span className="font-medium text-foreground">{actor}</span>
            {t.kind === 'reviewed' && <> {eventText(t)}</>}
          </span>
          <a href={t.url} target="_blank" rel="noreferrer" className="ml-auto shrink-0 hover:underline">
            {time}
          </a>
        </header>
        <Markdown html={t.bodyHtml} />
        {t.kind === 'reviewed' &&
          t.comments.map((c) => (
            <div key={c.url} className="mt-3 border-l-2 pl-3">
              <a
                href={c.url}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-xs break-all text-muted-foreground hover:text-foreground"
              >
                {c.path}
                {c.line !== null && `:${c.line}`}
              </a>
              <Markdown html={c.bodyHtml} />
            </div>
          ))}
      </article>
    </div>
  )
}

const REVIEWS: Record<string, [string, string]> = {
  APPROVED: ['approved this', 'text-emerald-400'],
  CHANGES_REQUESTED: ['requested changes', 'text-red-400'],
  DISMISSED: ['left a review that was dismissed', ''],
  PENDING: ['started a review', ''],
}

function eventText(t: Exclude<Event, { kind: 'comment' }>): React.ReactNode {
  switch (t.kind) {
    case 'closed':
      return `closed this${closedAs(t.stateReason)}`
    case 'reopened':
      return 'reopened this'
    case 'merged':
      return 'merged this'
    case 'ready':
      return 'marked this as ready for review'
    case 'drafted':
      return 'turned this into a draft'
    case 'force-pushed':
      return 'force-pushed the branch'
    case 'reviewed': {
      const [text, color] = REVIEWS[t.state] ?? ['reviewed this', '']
      return <span className={color}>{text}</span>
    }
    case 'review-requested':
      return `asked ${t.reviewer?.login ?? 'someone'} for a review`
    case 'labeled':
    case 'unlabeled':
      return (
        <>
          {t.kind === 'labeled' ? 'added' : 'removed'} <LabelBadge label={t.label} />
        </>
      )
    case 'assigned':
    case 'unassigned':
      return `${t.kind} ${t.assignee?.login ?? 'someone'}`
    case 'milestoned':
      return `added this to ${t.milestoneTitle}`
    case 'demilestoned':
      return `removed this from ${t.milestoneTitle}`
    case 'renamed':
      return `renamed this from “${t.previousTitle}” to “${t.currentTitle}”`
    case 'referenced':
      return (
        <>
          mentioned this in {t.source.kind === 'Issue' ? 'issue' : 'pull request'}{' '}
          <a {...linkTo(t.source.url)} className="text-foreground hover:underline">
            {t.source.title} #{t.source.number}
          </a>
        </>
      )
  }
}
