import { useQuery } from '@tanstack/react-query'
import {
  CheckCircleIcon,
  FolderIcon,
  GitCommitIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  LightbulbIcon,
  CircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton, StatCard } from '@/components/app-shell'
import { PersonAvatar } from '@/components/person-avatar'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { issueHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

import { getJson, useNow } from './api'

type Numbers = {
  openIssues: number
  openIdeas: number
  openPullRequests: number
  commitsThisWeek: number
}

type EventKind = 'commit' | 'issue-opened' | 'issue-closed' | 'pr-opened' | 'pr-merged' | 'pr-closed'

type Event = {
  repo: string
  kind: EventKind
  title: string
  number: number | null
  oid: string | null
  url: string
  at: string
  author: string | null
  authorAvatar: string | null
}

// Matches overview::Overview in crates/core.
type Overview = {
  totals: Numbers
  projects: (Numbers & { repo: string; ci: string | null })[]
  failingCi: string[]
  activity: Event[]
}

/** /: numbers, what needs attention and recent activity across the selected projects. */
export default function Dashboard() {
  const overview = useQuery({ queryKey: ['overview'], queryFn: () => getJson<Overview>('/api/overview') })
  const o = overview.data

  return (
    <AppShell title="Dashboard" actions={<RefreshButton />}>
      <PageHeader
        title="Dashboard"
        description={
          overview.isPending
            ? 'Loading your projects…'
            : o && `Across ${o.projects.length} selected ${o.projects.length === 1 ? 'project' : 'projects'}`
        }
      />
      {overview.isError && <Notice tone="error">{overview.error.message}</Notice>}
      {o?.projects.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <FolderIcon className="size-6 text-muted-foreground" />
            <Notice>No projects selected yet.</Notice>
            <a href="/projects" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Select projects
            </a>
          </CardContent>
        </Card>
      )}
      {(overview.isPending || (o && o.projects.length > 0)) && (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard icon={LightbulbIcon} label="Ideas" value={o?.totals.openIdeas ?? '–'} hint="open" />
            <StatCard
              icon={CircleIcon}
              label="Issues"
              value={o ? o.totals.openIssues - o.totals.openIdeas : '–'}
              hint="open, without ideas"
            />
            <StatCard
              icon={GitPullRequestIcon}
              label="Pull requests"
              value={o?.totals.openPullRequests ?? '–'}
              hint="open"
            />
            <StatCard
              icon={GitCommitIcon}
              label="Commits"
              value={o?.totals.commitsThisWeek ?? '–'}
              hint="last 7 days"
            />
          </div>
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Panel title="Needs attention">{o ? <Attention o={o} /> : <Loading />}</Panel>
            <Panel title="Recent activity">{o ? <Activity events={o.activity} /> : <Loading />}</Panel>
          </div>
        </>
      )}
    </AppShell>
  )
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-panel p-1 ring-1 ring-border">
      <h2 className="px-2 pt-1 pb-3 text-sm font-medium">{title}</h2>
      {children}
    </section>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-14 rounded-lg" />
      ))}
    </div>
  )
}

function List({ children }: { children: React.ReactNode }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl bg-card ring-1 ring-border">{children}</ul>
  )
}

/** Failing CI first, then projects with open pull requests. */
function Attention({ o }: { o: Overview }) {
  const items = [
    ...o.failingCi.map((repo) => ({
      repo,
      href: `/projects/${repo}`,
      icon: <XCircleIcon className="size-4 shrink-0 text-red-400" />,
      text: 'CI is failing on the default branch',
    })),
    ...o.projects
      .filter((p) => p.openPullRequests > 0)
      .map((p) => ({
        repo: p.repo,
        href: `/projects/${p.repo}?tab=prs`,
        icon: <GitPullRequestIcon className="size-4 shrink-0 text-emerald-400" />,
        text: `${p.openPullRequests} open pull ${p.openPullRequests === 1 ? 'request' : 'requests'}`,
      })),
  ]
  if (items.length === 0) {
    return (
      <p className="flex items-center gap-2 px-2 pb-3 text-sm text-muted-foreground">
        <CheckCircleIcon className="size-4 text-emerald-400" /> Nothing needs attention.
      </p>
    )
  }
  return (
    <List>
      {items.map(({ repo, href, icon, text }) => (
        <li key={href} className="flex items-center gap-3 px-4 py-3 text-sm">
          <ProjectChip repo={repo} />
          <div className="min-w-0 flex-1">
            <a href={href} title={repo} className="block truncate font-medium hover:underline">
              {repoName(repo)}
            </a>
            <p className="truncate text-xs text-muted-foreground">{text}</p>
          </div>
          {icon}
        </li>
      ))}
    </List>
  )
}

const EVENTS: Record<EventKind, [string, React.ComponentType<{ className?: string }>, string]> = {
  commit: ['Commit', GitCommitIcon, 'text-muted-foreground'],
  'issue-opened': ['Issue opened', CircleIcon, 'text-emerald-400'],
  'issue-closed': ['Issue closed', CheckCircleIcon, 'text-violet-400'],
  'pr-opened': ['Pull request opened', GitPullRequestIcon, 'text-emerald-400'],
  'pr-merged': ['Pull request merged', GitMergeIcon, 'text-violet-400'],
  'pr-closed': ['Pull request closed', GitPullRequestIcon, 'text-red-400'],
}

function Activity({ events }: { events: Event[] }) {
  const now = useNow(60_000)
  if (events.length === 0) {
    return <p className="px-2 pb-3 text-sm text-muted-foreground">No activity yet.</p>
  }
  return (
    <List>
      {events.map((e) => {
        const [label, Icon, color] = EVENTS[e.kind]
        // Commits and issues have a page here; PRs open on GitHub.
        const link = e.oid
          ? { href: `/projects/${e.repo}/commits/${e.oid}` }
          : e.kind.startsWith('issue')
            ? { href: issueHref(e.repo, e.number!) }
            : { href: e.url, target: '_blank', rel: 'noreferrer' }
        return (
          <li key={`${e.kind} ${e.url}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <Icon className={cn('size-4 shrink-0', color)} />
            <div className="min-w-0 flex-1">
              <a {...link} title={e.title} className="block truncate hover:underline">
                {e.title}
              </a>
              <p className="truncate text-xs text-muted-foreground">
                {label}{' '}
                <span className="font-mono">{e.oid ? e.oid.slice(0, 7) : `#${e.number}`}</span> in{' '}
                <a href={`/projects/${e.repo}`} className="hover:text-foreground">
                  {repoName(e.repo)}
                </a>
              </p>
            </div>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <PersonAvatar login={e.author} avatarUrl={e.authorAvatar} />
              <time dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                {timeAgo(new Date(e.at).getTime(), now)}
              </time>
            </span>
          </li>
        )
      })}
    </List>
  )
}
