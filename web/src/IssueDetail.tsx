import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, CircleCheck, CircleDot, ExternalLink } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice, RefreshButton } from '@/components/app-shell'
import { type Issue, LabelBadge } from '@/components/issue-row'
import { PersonAvatar } from '@/components/person-avatar'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { issueHref, issueNeighbors } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

import { getJson, send, useNow } from './api'

// Matches issues::IssueDetail in crates/core.
type IssueDetail = Issue & {
  state: 'OPEN' | 'CLOSED'
  stateReason: string | null
  createdAt: string
  bodyHtml: string
  milestone: { title: string; url: string; dueOn: string | null } | null
  parent: IssueLink | null
  subIssues: IssueLink[]
  timeline: TimelineItem[]
}

type IssueLink = { repo: string; number: number; title: string; url: string; state: 'OPEN' | 'CLOSED' }

type Person = { login: string; avatarUrl: string }

type TimelineItem = { actor: Person | null; createdAt: string } & Event

type Event =
  | { kind: 'comment'; bodyHtml: string; url: string }
  | { kind: 'closed'; stateReason: string | null }
  | { kind: 'reopened' }
  | { kind: 'labeled' | 'unlabeled'; label: { name: string; color: string } }
  | { kind: 'assigned' | 'unassigned'; assignee: Person | null }
  | { kind: 'milestoned' | 'demilestoned'; milestoneTitle: string }
  | { kind: 'renamed'; previousTitle: string; currentTitle: string }
  | { kind: 'referenced'; source: { kind: string; repo: string; number: number; title: string; url: string } }

/** /projects/{owner}/{repo}/issues/{number} */
export default function IssueDetailPage({ repo, number }: { repo: string; number: number }) {
  const issue = useQuery({
    queryKey: ['issue', repo, number],
    queryFn: () => getJson<IssueDetail>(`/api/projects/${repo}/issues/${number}`),
  })
  const { previous, next } = issueNeighbors(issueHref(repo, number))

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href="/issues" className="hover:text-foreground">
            Issues
          </a>{' '}
          /{' '}
          <a href={`/projects/${repo}?tab=issues`} className="hover:text-foreground">
            {repoName(repo)}
          </a>{' '}
          / <span className="font-mono text-foreground">#{number}</span>
        </span>
      }
      actions={
        <>
          {(previous || next) && (
            <nav aria-label="Issues in this list" className="flex gap-1">
              <Neighbor href={previous} label="Previous issue" icon={ChevronLeft} />
              <Neighbor href={next} label="Next issue" icon={ChevronRight} />
            </nav>
          )}
          <RefreshButton />
        </>
      }
    >
      {issue.isPending && (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      )}
      {issue.isError && <Notice tone="error">{issue.error.message}</Notice>}
      {issue.data && <Detail repo={repo} i={issue.data} />}
    </AppShell>
  )
}

function Neighbor({
  href,
  label,
  icon: Icon,
}: {
  href: string | undefined
  label: string
  icon: React.ComponentType
}) {
  const className = buttonVariants({ variant: 'outline', size: 'icon-sm' })
  return href ? (
    <a href={href} aria-label={label} title={label} className={className}>
      <Icon />
    </a>
  ) : (
    <span aria-hidden className={cn(className, 'opacity-40')}>
      <Icon />
    </span>
  )
}

function Detail({ repo, i }: { repo: string; i: IssueDetail }) {
  const now = useNow(60_000)
  const done = i.subIssues.filter((s) => s.state === 'CLOSED').length

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {i.title} <span className="font-normal text-muted-foreground">#{i.number}</span>
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <StateBadge state={i.state} reason={i.stateReason} />
          <span>
            {i.author ?? 'unknown'} opened {timeAgo(new Date(i.createdAt).getTime(), now)}
          </span>
          <a
            href={i.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:text-foreground"
          >
            Open on GitHub <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-label="Description" className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">
            {i.bodyHtml ? (
              <Markdown html={i.bodyHtml} />
            ) : (
              <p className="text-sm text-muted-foreground">No description.</p>
            )}
          </section>
          {i.subIssues.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium">
                Sub-issues{' '}
                <span className="text-muted-foreground tabular-nums">
                  {done} of {i.subIssues.length} done
                </span>
              </h2>
              <ul className="divide-y overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
                {i.subIssues.map((s) => (
                  <li key={s.url} className="px-4 py-2.5 text-sm">
                    <LinkedIssue link={s} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 className="mb-3 text-sm font-medium">Activity</h2>
            {i.timeline.length === 0 && <p className="text-sm text-muted-foreground">No activity yet.</p>}
            <ol className="flex flex-col gap-3">
              {i.timeline.map((t, index) => (
                <li key={index}>
                  <TimelineEntry t={t} now={now} />
                </li>
              ))}
            </ol>
          </section>
          <Reply repo={repo} number={i.number} state={i.state} />
        </div>
        <aside
          aria-label="Properties"
          className="order-first rounded-xl bg-card p-5 ring-1 ring-foreground/10 lg:order-none"
        >
          <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-1">
            <Property name="Assignees">
              {i.assignees.length > 0 && (
                <ul className="flex flex-col gap-1.5">
                  {i.assignees.map((a) => (
                    <li key={a.login} className="flex items-center gap-2">
                      <PersonAvatar login={a.login} avatarUrl={a.avatarUrl} /> {a.login}
                    </li>
                  ))}
                </ul>
              )}
            </Property>
            <Property name="Labels">
              {i.labels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {i.labels.map((l) => (
                    <LabelBadge key={l.name} label={l} />
                  ))}
                </div>
              )}
            </Property>
            <Property name="Milestone">
              {i.milestone && (
                <>
                  <a href={i.milestone.url} target="_blank" rel="noreferrer" className="hover:underline">
                    {i.milestone.title}
                  </a>
                  {i.milestone.dueOn && (
                    <span className="block text-xs text-muted-foreground">
                      due {new Date(i.milestone.dueOn).toLocaleDateString()}
                    </span>
                  )}
                </>
              )}
            </Property>
            <Property name="Parent">{i.parent && <LinkedIssue link={i.parent} />}</Property>
          </dl>
        </aside>
      </div>
    </>
  )
}

function Property({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1.5 text-xs text-muted-foreground">{name}</dt>
      <dd>{children || <span className="text-muted-foreground">None</span>}</dd>
    </div>
  )
}

function StateIcon({ state }: { state: 'OPEN' | 'CLOSED' }) {
  return state === 'OPEN' ? (
    <CircleDot className="size-4 shrink-0 text-emerald-400" aria-label="Open" />
  ) : (
    <CircleCheck className="size-4 shrink-0 text-violet-400" aria-label="Closed" />
  )
}

function StateBadge({ state, reason }: { state: 'OPEN' | 'CLOSED'; reason: string | null }) {
  return (
    <span
      className={cn(
        'rounded-full px-2.5 py-0.5 text-xs font-medium',
        state === 'OPEN' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-violet-500/15 text-violet-300',
      )}
    >
      {state === 'OPEN' ? 'Open' : `Closed${closedAs(reason)}`}
    </span>
  )
}

/** " as not planned"; plain "Closed" already means completed. */
const closedAs = (reason: string | null) =>
  reason === 'NOT_PLANNED' || reason === 'DUPLICATE' ? ` as ${reason.toLowerCase().replace('_', ' ')}` : ''

function LinkedIssue({ link }: { link: IssueLink }) {
  return (
    <a href={issueHref(link.repo, link.number)} className="flex items-start gap-2 hover:underline">
      <span className="mt-0.5">
        <StateIcon state={link.state} />
      </span>
      <span className="min-w-0">
        {link.title} <span className="text-muted-foreground">#{link.number}</span>
      </span>
    </a>
  )
}

/** HTML from GitHub's `bodyHTML`, which GitHub renders from Markdown and sanitizes. */
function Markdown({ html }: { html: string }) {
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

function TimelineEntry({ t, now }: { t: TimelineItem; now: number }) {
  const actor = t.actor?.login ?? 'someone'
  const time = (
    <time dateTime={t.createdAt} title={new Date(t.createdAt).toLocaleString()}>
      {timeAgo(new Date(t.createdAt).getTime(), now)}
    </time>
  )
  const avatar = <PersonAvatar login={actor} avatarUrl={t.actor?.avatarUrl} />

  if (t.kind === 'comment') {
    return (
      <article className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <header className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          {avatar}
          <span className="font-medium text-foreground">{actor}</span>
          <a href={t.url} target="_blank" rel="noreferrer" className="hover:text-foreground">
            commented {time}
          </a>
        </header>
        <div className="p-4">
          <Markdown html={t.bodyHtml} />
        </div>
      </article>
    )
  }
  return (
    <p className="flex items-start gap-2 px-4 text-xs leading-5 text-muted-foreground">
      {avatar}
      <span className="min-w-0 break-words">
        <span className="font-medium text-foreground">{actor}</span> {eventText(t)} · {time}
      </span>
    </p>
  )
}

function eventText(t: Exclude<Event, { kind: 'comment' }>): React.ReactNode {
  switch (t.kind) {
    case 'closed':
      return `closed this${closedAs(t.stateReason)}`
    case 'reopened':
      return 'reopened this'
    case 'labeled':
      return (
        <>
          added <LabelBadge label={t.label} />
        </>
      )
    case 'unlabeled':
      return (
        <>
          removed <LabelBadge label={t.label} />
        </>
      )
    case 'assigned':
      return `assigned ${t.assignee?.login ?? 'someone'}`
    case 'unassigned':
      return `unassigned ${t.assignee?.login ?? 'someone'}`
    case 'milestoned':
      return `added this to ${t.milestoneTitle}`
    case 'demilestoned':
      return `removed this from ${t.milestoneTitle}`
    case 'renamed':
      return `renamed this from “${t.previousTitle}” to “${t.currentTitle}”`
    case 'referenced': {
      const { source } = t
      const isIssue = source.kind === 'Issue'
      return (
        <>
          mentioned this in {isIssue ? 'issue' : 'pull request'}{' '}
          <a
            {...(isIssue
              ? { href: issueHref(source.repo, source.number) }
              : { href: source.url, target: '_blank', rel: 'noreferrer' })}
            className="text-foreground hover:underline"
          >
            {source.title} #{source.number}
          </a>
        </>
      )
    }
  }
}

/** Comment box plus Close / Reopen. */
function Reply({ repo, number, state }: { repo: string; number: number; state: 'OPEN' | 'CLOSED' }) {
  const queryClient = useQueryClient()
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = `/api/projects/${repo}/issues/${number}`

  async function save(write: () => Promise<void>) {
    setSaving(true)
    setError(null)
    try {
      await write()
      // The server cleared its cache, so this refetches fresh data.
      await queryClient.invalidateQueries({ queryKey: ['issue', repo, number] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save(async () => {
          await send(`${url}/comments`, 'POST', { body })
          setBody('')
        })
      }}
      className="flex flex-col gap-3"
    >
      <Textarea
        aria-label="Add a comment"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Add a comment (Markdown works)"
        rows={3}
      />
      {error && (
        <div role="alert">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={() => save(() => send(url, 'PATCH', { state: state === 'OPEN' ? 'closed' : 'open' }))}
        >
          {state === 'OPEN' ? 'Close issue' : 'Reopen issue'}
        </Button>
        <Button type="submit" disabled={saving || !body.trim()}>
          Comment
        </Button>
      </div>
    </form>
  )
}
