import { useQuery } from '@tanstack/react-query'
import {
  ArrowSquareOutIcon,
  ChatCircleIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  CircleIcon,
  TagIcon,
} from '@phosphor-icons/react'

import { Notice } from '@/components/app-shell'
import { PersonAvatar } from '@/components/person-avatar'
import { Skeleton } from '@/components/ui/skeleton'
import { issueHref } from '@/lib/issue'
import { groupByDay, timeAgo } from '@/lib/utils'

import { getJson, useNow } from './api'

// Matches events::Event in crates/core.
type Event = {
  id: string
  actor: string
  avatarUrl: string
  action: string
  subject: 'push' | 'issue' | 'pull' | 'release'
  number: number | null
  title: string | null
  url: string
  createdAt: string
}

const SUBJECTS = {
  push: ['branch', GitCommitIcon],
  issue: ['issue', CircleIcon],
  pull: ['pull request', GitPullRequestIcon],
  release: ['release', TagIcon],
} as const

/** The project page's Activity tab: who did what lately, under a heading per day. */
export function ProjectActivity({ repo }: { repo: string }) {
  const now = useNow(60_000)
  const events = useQuery({
    queryKey: ['project-events', repo],
    queryFn: () => getJson<Event[]>(`/api/projects/${repo}/events`),
  })

  if (events.isPending) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>
    )
  }
  if (events.isError) return <Notice tone="error">{events.error.message}</Notice>
  if (events.data.length === 0) {
    return <p className="px-2 py-3 text-sm text-muted-foreground">No recent activity on GitHub.</p>
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
        {groupByDay(events.data, (e) => e.createdAt).map(([day, list]) => (
          <section key={day}>
            <h2 className="border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">{day}</h2>
            <ul className="divide-y border-b">
              {list.map((e) => (
                <EventRow key={e.id} e={e} repo={repo} now={now} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        <a
          href={`https://github.com/${repo}/activity`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          All pushes and merges on GitHub <ArrowSquareOutIcon className="size-3.5" />
        </a>
      </p>
    </div>
  )
}

function EventRow({ e, repo, now }: { e: Event; repo: string; now: number }) {
  const [label, SubjectIcon] = SUBJECTS[e.subject]
  const Icon = e.action === 'commented on' ? ChatCircleIcon : SubjectIcon
  // Issues have a page here; everything else opens on GitHub.
  const link =
    e.subject === 'issue' && e.number !== null
      ? { href: issueHref(repo, e.number) }
      : { href: e.url, target: '_blank', rel: 'noreferrer' }
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <PersonAvatar login={e.actor} avatarUrl={e.avatarUrl} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <a {...link} className="block truncate hover:underline">
          {e.title ?? `#${e.number}`}
        </a>
        <p className="text-xs break-words text-muted-foreground">
          {e.actor} {e.action} {label}
          {e.number !== null && ` #${e.number}`}
        </p>
      </div>
      <time
        dateTime={e.createdAt}
        title={new Date(e.createdAt).toLocaleString()}
        className="shrink-0 text-xs text-muted-foreground"
      >
        {timeAgo(new Date(e.createdAt).getTime(), now)}
      </time>
    </li>
  )
}
