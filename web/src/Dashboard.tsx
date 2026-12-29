import { useQuery } from '@tanstack/react-query'
import {
  type Icon,
  CheckCircleIcon,
  CircleHalfIcon,
  CircleIcon,
  FolderIcon,
  GitCommitIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  LightbulbIcon,
  StackIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { CardLink, DashboardCard } from '@/components/dashboard-card'
import { CommitChart, ProgressChart } from '@/components/dashboard-charts'
import { FilterSelect } from '@/components/filter-select'
import { ListCard, ProjectsTable } from '@/components/overview-cards'
import { PersonAvatar } from '@/components/person-avatar'
import { ProjectCards } from '@/components/project-cards'
import { PullRequests } from '@/components/pull-requests'
import { StatusIcon } from '@/components/status-icon'
import { WeekCalendar, WeekTimeline } from '@/components/week-cards'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useBoard } from '@/lib/board'
import { formatDateTime, weekDays, weekStart } from '@/lib/calendar'
import { useEntries } from '@/lib/entries'
import { issueHref, linkTo } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

import { getJson, useIdeas, useMe, useNotifications, useNow, useOwner } from './api'

type Numbers = {
  openIssues: number
  closedIssues: number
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
  projects: (Numbers & { repo: string; cover: string | null; ci: string | null; commitsByWeek: number[]; lastCommit: Event | null })[]
  failingCi: string[]
  /** First day of each week in `commitsByWeek`. */
  weeks: string[]
  activity: Event[]
}

/** How many activity entries to show. */
const RECENT = 15

function greeting(hour: number): string {
  if (hour < 12) return 'Good morning'
  return hour < 18 ? 'Good afternoon' : 'Good evening'
}

function attentionText(count: number): string {
  if (count === 0) return 'nothing needs attention'
  return count === 1 ? '1 thing needs attention' : `${count} things need attention`
}

/** /: how the selected projects are going, what needs attention and recent activity. */
export default function Dashboard() {
  const overview = useQuery({ queryKey: ['overview'], queryFn: () => getJson<Overview>('/api/overview') })
  // Same data as the Board page: only its status tells what's in progress.
  const board = useBoard()
  const me = useMe()
  const notifications = useNotifications()
  const allUnread = notifications.data?.filter((n) => n.unread)
  const unread = allUnread?.length
  const ideas = useIdeas()
  const hour = new Date(useNow(60_000)).getHours()
  const [repo, setRepo] = useState('')

  const o = overview.data
  const projects = (o?.projects ?? []).filter((p) => !repo || p.repo === repo)
  const attention = needsAttention(projects, o?.failingCi ?? [])
  const sum = (count: (p: Overview['projects'][number]) => number) => projects.reduce((n, p) => n + count(p), 0)
  const open = sum((p) => p.openIssues)
  const inRepo = (i: { repo: string }) => !repo || i.repo === repo
  const started = board.data?.cards.filter((c) => c.status === 'in-progress' && inRepo(c))
  const inProgress = started?.length
  const weeks = o?.weeks ?? []
  const commits = weeks.map((_, i) => sum((p) => p.commitsByWeek[i]))
  const [previous, latest] = commits.slice(-2)
  const scope = repo ? repoName(repo) : `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`
  const closed = sum((p) => p.closedIssues)
  const percentDone = Math.round((closed / Math.max(closed + open, 1)) * 100)
  const week = weekDays(weekStart(new Date(useNow(60_000))))
  const calendar = useEntries(week)
  const weekEntries = calendar.data?.filter(inRepo)
  const error = overview.error ?? board.error ?? calendar.error ?? notifications.error ?? ideas.error
  const owner = useOwner()
  const firstName = me.data && (me.data.name?.split(' ')[0] ?? me.data.login)

  return (
    <AppShell title="Dashboard" actions={<RefreshButton />}>
      <PageHeader
        title={!owner ? 'Dashboard' : firstName ? `${greeting(hour)}, ${firstName}` : greeting(hour)}
        description={
          <>
            {!owner ? (
              'How the public projects are going.'
            ) : unread === undefined ? (
              'Loading the projects…'
            ) : (
              <>
                You have{' '}
                <a href="/inbox" className="font-medium text-brand hover:underline">
                  {unread} unread {unread === 1 ? 'notification' : 'notifications'}
                </a>
                {o && ` and ${attentionText(attention.length)}`}.
              </>
            )}
          </>
        }
        action={
          o &&
          o.projects.length > 1 && (
            <FilterSelect name="Project" all="All projects" value={repo} onChange={setRepo}>
              {o.projects.map((p) => (
                <option key={p.repo} value={p.repo}>
                  {repoName(p.repo)}
                </option>
              ))}
            </FilterSelect>
          )
        }
      />
      {error && (
        <div className="mb-4">
          <Notice tone="error">{error.message}</Notice>
        </div>
      )}
      {o?.projects.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <FolderIcon className="size-6 text-muted-foreground" />
            <Notice>No projects selected yet.</Notice>
            {owner && (
              <a href="/projects" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                Select projects
              </a>
            )}
          </CardContent>
        </Card>
      )}
      {(overview.isPending || (o && o.projects.length > 0)) && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22.5rem]">
          <ul className="grid gap-1 rounded-2xl bg-panel p-1 ring-1 ring-border sm:grid-cols-2 lg:grid-cols-4 xl:col-span-2">
            <Stat
              href={repo ? `/projects/${repo}` : '/projects'}
              icon={FolderIcon}
              color="bg-primary"
              hint="Selected"
              label="Projects"
              value={o && projects.length}
            />
            <Stat
              href={repo ? `/projects/${repo}?tab=issues` : '/issues'}
              icon={StackIcon}
              color="bg-sky-400"
              hint="Ideas included"
              label="Open issues"
              value={o && open}
            />
            <Stat
              href={boardHref(repo)}
              icon={CircleHalfIcon}
              color="bg-amber-400"
              hint="Being worked on"
              label="In progress"
              value={inProgress}
            />
            <Stat
              href={repo ? `/projects/${repo}?tab=ideas` : '/ideas'}
              icon={LightbulbIcon}
              color="bg-violet-400"
              hint="To look into"
              label="Ideas"
              value={o && sum((p) => p.openIdeas)}
            />
          </ul>
          <PullRequests repo={repo} className="xl:col-span-2" />
          <ProjectCards projects={o && projects} className="xl:col-span-2" />
          <WeekTimeline
            week={week}
            entries={weekEntries}
            projects={projects.map((p) => ({
              ...p,
              inProgress: board.data?.cards.filter((c) => c.status === 'in-progress' && c.repo === p.repo).length ?? 0,
            }))}
          />
          <DashboardCard
            title="Progress"
            description={o && `${percentDone}% of issues done · ${scope}`}
            action={<CardLink href={boardHref(repo)}>Board</CardLink>}
          >
            {o && inProgress !== undefined ? (
              <div className="flex flex-1 flex-col gap-6">
                <ProgressChart done={closed} inProgress={inProgress} todo={Math.max(open - inProgress, 0)} />
              </div>
            ) : (
              <Loading />
            )}
          </DashboardCard>
          <DashboardCard
            title="Commits"
            description="Per week. Drag the strip below to see up to half a year"
            action={repo && <CardLink href={`/projects/${repo}?tab=activity`}>Activity</CardLink>}
          >
            {o ? (
              <>
                <dl className="mb-4 flex gap-8">
                  <Figure label="Last 7 days" value={latest} />
                  <Figure label="7 days before" value={previous} />
                </dl>
                <CommitChart weeks={weeks} counts={commits} />
              </>
            ) : (
              <Loading />
            )}
          </DashboardCard>
          <WeekCalendar week={week} entries={weekEntries} />
          <div className={cn('grid gap-4 md:grid-cols-2 xl:col-span-2', owner && 'xl:grid-cols-3')}>
            <ListCard
              title="In progress"
              count={(n) => (n === 1 ? '1 issue being worked on' : `${n} issues being worked on`)}
              link={{ href: repo ? `/projects/${repo}?tab=issues` : '/issues', text: 'Issues' }}
              empty="Nothing in progress."
              items={started?.map((c) => ({
                key: c.url,
                icon: <StatusIcon status={c.status} />,
                title: c.title,
                about: `${repoName(c.repo)} #${c.number}`,
                at: c.updatedAt,
                link: { href: issueHref(c.repo, c.number) },
              }))}
            />
            {owner && (
              <ListCard
                title="Unread"
                count={(n) => (n === 1 ? '1 notification' : `${n} notifications`)}
                link={{ href: '/inbox', text: 'Inbox' }}
                empty="You're all caught up."
                items={allUnread?.filter(inRepo).map((n) => ({
                  key: n.id,
                  icon: <span className="mx-1 size-1.5 rounded-full bg-brand" />,
                  title: n.title,
                  about: repoName(n.repo),
                  at: n.updatedAt,
                  link: linkTo(n.url),
                }))}
              />
            )}
            <ListCard
              title="Latest ideas"
              count={(n) => (n === 1 ? '1 open idea' : `${n} open ideas`)}
              link={{ href: repo ? `/projects/${repo}?tab=ideas` : '/ideas', text: 'Ideas' }}
              empty="No ideas yet."
              className={cn(owner && 'md:max-xl:col-span-2')}
              items={ideas.data?.filter(inRepo).map((i) => ({
                key: i.url,
                icon: <LightbulbIcon className="size-3.5 text-violet-400" />,
                title: i.title,
                about: `${repoName(i.repo)} #${i.number}`,
                at: i.createdAt,
                link: { href: issueHref(i.repo, i.number) },
              }))}
            />
          </div>
          <ProjectsTable projects={o && projects} />
          <DashboardCard title="Needs attention" description="Failing CI and open pull requests" className="self-start">
            {o ? <Attention items={attention} /> : <Loading />}
          </DashboardCard>
          <DashboardCard title="Recent activity" description={scope} className="xl:col-span-2">
            {o ? (
              <Activity events={o.activity.filter((e) => !repo || e.repo === repo).slice(0, RECENT)} />
            ) : (
              <Loading />
            )}
          </DashboardCard>
        </div>
      )}
    </AppShell>
  )
}

const boardHref = (repo: string) => (repo ? `/board?project=${repo}` : '/board')

function Stat({
  href,
  icon: Icon,
  color,
  hint,
  label,
  value,
}: {
  href: string
  icon: Icon
  color: string
  hint: string
  label: string
  value: number | undefined
}) {
  return (
    <li>
      <a
        href={href}
        className="flex items-center gap-2.5 rounded-xl bg-card p-3 ring-1 ring-border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg text-primary-foreground', color)}>
          <Icon weight="fill" className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-muted-foreground">{hint}</span>
          <span className="block truncate text-sm font-medium">{label}</span>
        </span>
        <span className="text-[18px] leading-[26px] font-semibold tracking-tight tabular-nums">{value ?? '–'}</span>
      </a>
    </li>
  )
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-[18px] leading-[26px] font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>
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
    <ul className="-my-3 divide-y">{children}</ul>
  )
}

type AttentionItem = { repo: string; href: string; icon: React.ReactNode; text: string }

/** Failing CI first, then projects with open pull requests. */
function needsAttention(projects: Overview['projects'], failingCi: string[]): AttentionItem[] {
  return [
    ...projects
      .filter((p) => failingCi.includes(p.repo))
      .map((p) => ({
        repo: p.repo,
        href: `/projects/${p.repo}`,
        icon: <XCircleIcon className="size-4 shrink-0 text-red-400" />,
        text: 'CI is failing on the default branch',
      })),
    ...projects
      .filter((p) => p.openPullRequests > 0)
      .map((p) => ({
        repo: p.repo,
        href: `/projects/${p.repo}?tab=prs`,
        icon: <GitPullRequestIcon className="size-4 shrink-0 text-emerald-400" />,
        text: `${p.openPullRequests} open pull ${p.openPullRequests === 1 ? 'request' : 'requests'}`,
      })),
  ]
}

function Attention({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckCircleIcon className="size-4 text-emerald-400" /> Nothing needs attention.
      </p>
    )
  }
  return (
    <List>
      {items.map(({ repo, href, icon, text }) => (
        <li key={href} className="flex items-center gap-3 py-3 text-sm compact:py-1.5">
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
    return <p className="text-sm text-muted-foreground">No activity yet.</p>
  }
  return (
    <List>
      {events.map((e) => {
        const [label, Icon, color] = EVENTS[e.kind]
        return (
          <li key={`${e.kind} ${e.url}`} className="flex items-center gap-3 py-2.5 text-sm compact:py-1.5">
            <Icon className={cn('size-4 shrink-0', color)} />
            <div className="min-w-0 flex-1">
              <a {...linkTo(e.url)} title={e.title} className="block truncate hover:underline">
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
              <time dateTime={e.at} title={formatDateTime(e.at)}>
                {timeAgo(new Date(e.at).getTime(), now)}
              </time>
            </span>
          </li>
        )
      })}
    </List>
  )
}
