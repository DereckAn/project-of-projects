import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArchiveIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  DownloadSimpleIcon,
  ListIcon,
  LockIcon,
  MagnifyingGlassIcon,
  PackageIcon,
  PlugsConnectedIcon,
  PlugsIcon,
  CircleIcon,
  SquaresFourIcon,
  StarIcon,
  TagIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { InitRepo } from '@/components/init-repo'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/calendar'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, send, useConnection, useOwner } from './api'

// Matches gh::Repo in crates/core.
type Repo = {
  nameWithOwner: string
  description: string | null
  updatedAt: string
  isPrivate: boolean
  initialized: boolean
  /** The open pull request that initializes it. */
  initPr: string | null
  cover: string | null
  status: 'active' | 'archived' | 'in-progress' | null
  openIssues: number
  closedIssues: number
  ci: string | null
  latestRelease: { tagName: string; publishedAt: string | null; downloadCount: number } | null
  packageTypes: string[] | null
}

// Matches GET /api/projects.
type Project = { repo: string; added: string; pinned: boolean }

type Filter = 'all' | 'selected' | 'uninitialized'
type View = 'list' | 'grid'
type GroupBy = 'status' | 'selection'

const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['selected', 'Selected'],
  ['uninitialized', 'Not initialized'],
]

// Through the server's image proxy, so private repos' covers load too.
function coverUrl(repo: Repo): string | null {
  if (!repo.cover) return null
  return `/api/img/${repo.nameWithOwner}/${repo.cover.replace(/^\//, '')}`
}


const icon = (Icon: React.ComponentType<{ className?: string }>, color: string) => (
  <Icon className={cn('size-4', color)} />
)

export default function Catalog() {
  const repos = useQuery({ queryKey: ['repos'], queryFn: () => getJson<Repo[]>('/api/repos') })
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => getJson<Project[]>('/api/projects'),
  })
  const owner = useOwner()
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<View>('list')
  const [groupBy, setGroupBy] = useState<GroupBy>('status')
  const [search, setSearch] = useState('')

  const selected = new Set(projects.data?.map((p) => p.repo))
  const pinned = new Set(projects.data?.filter((p) => p.pinned).map((p) => p.repo))
  const all = repos.data ?? []
  const counts: Record<Filter, number> = {
    all: all.length,
    selected: all.filter((r) => selected.has(r.nameWithOwner)).length,
    uninitialized: all.filter((r) => !r.initialized).length,
  }
  const query = search.trim().toLowerCase()
  const shown = all.filter(
    (r) =>
      (filter === 'selected'
        ? selected.has(r.nameWithOwner)
        : filter === 'uninitialized'
          ? !r.initialized
          : true) &&
      (!query ||
        r.nameWithOwner.toLowerCase().includes(query) ||
        r.description?.toLowerCase().includes(query)),
  )
  // Pinned, then selected, then by name.
  const rank = (r: Repo) => (pinned.has(r.nameWithOwner) ? 0 : selected.has(r.nameWithOwner) ? 1 : 2)
  const ordered = [...shown].sort((a, b) => rank(a) - rank(b))
  const groups: [string, React.ReactNode, Repo[]][] =
    groupBy === 'status'
      ? [
          ['In progress', icon(CircleIcon, 'text-amber-400'), ordered.filter((r) => r.status === 'in-progress')],
          ['Active', icon(CheckCircleIcon, 'text-emerald-400'), ordered.filter((r) => r.status === 'active')],
          ['Archived', icon(ArchiveIcon, 'text-muted-foreground'), ordered.filter((r) => r.status === 'archived')],
          ['Not initialized', icon(CircleDashedIcon, 'text-muted-foreground'), ordered.filter((r) => !r.initialized)],
        ]
      : [
          ['Selected', icon(StarIcon, 'text-amber-400'), ordered.filter((r) => selected.has(r.nameWithOwner))],
          [
            'Initialized',
            icon(CheckCircleIcon, 'text-emerald-400'),
            ordered.filter((r) => r.initialized && !selected.has(r.nameWithOwner)),
          ],
          ['Not initialized', icon(CircleDashedIcon, 'text-muted-foreground'), ordered.filter((r) => !r.initialized)],
        ]
  const error = repos.error ?? projects.error
  const loading = repos.isPending || projects.isPending

  return (
    <AppShell
      title="Projects"
      actions={<RefreshButton />}
    >
      <PageHeader
        title="Projects"
        description={
          loading
            ? 'Loading the repos…'
            : !owner
              ? `${all.length} public ${all.length === 1 ? 'project' : 'projects'}`
              : [
                `${all.length} repos`,
                `${counts.selected} selected`,
                `${all.length - counts.uninitialized} initialized`,
                `${all.filter((r) => r.isPrivate).length} private`,
              ].join(' · ')
        }
      />

      <div className="rounded-2xl bg-panel p-1 ring-1 ring-border">
        <div className="flex flex-wrap items-center gap-2 p-2">
          <div className="relative w-full sm:w-64">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects…"
              aria-label="Search projects"
              className="pl-8"
            />
          </div>
          {owner && (
            <>
              <div className="flex rounded-xl bg-input p-0.5 [&>button]:rounded-lg" role="group" aria-label="Filter repos">
                {FILTERS.map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant="ghost"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={cn(filter === key && 'bg-card text-foreground hover:bg-card')}
                  >
                    {label}
                    <span className="text-muted-foreground tabular-nums">{counts[key]}</span>
                  </Button>
                ))}
              </div>
              <div className="flex items-center rounded-xl bg-input p-0.5 [&>button]:rounded-lg" role="group" aria-label="Group by">
                <span className="px-2 text-xs text-muted-foreground">Group</span>
                {(
                  [
                    ['status', 'Status'],
                    ['selection', 'Selection'],
                  ] as const
                ).map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant="ghost"
                    aria-pressed={groupBy === key}
                    onClick={() => setGroupBy(key)}
                    className={cn(groupBy === key && 'bg-card text-foreground hover:bg-card')}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </>
          )}
          <div className="ml-auto flex rounded-xl bg-input p-0.5 [&>button]:rounded-lg" role="group" aria-label="View">
            {(
              [
                ['list', 'List', ListIcon],
                ['grid', 'Grid', SquaresFourIcon],
              ] as const
            ).map(([key, label, Icon]) => (
              <Button
                key={key}
                size="sm"
                variant="ghost"
                aria-pressed={view === key}
                onClick={() => setView(key)}
                className={cn(view === key && 'bg-card text-foreground hover:bg-card')}
              >
                <Icon /> {label}
              </Button>
            ))}
          </div>
        </div>

        {error && (
          <div className="p-4">
            <Notice tone="error">{error.message}</Notice>
          </div>
        )}
        {loading && (
          <div className="flex flex-col gap-2 p-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
        )}
        {!loading && !error && shown.length === 0 && (
          <div className="p-6">
            <Notice>Nothing matches.</Notice>
          </div>
        )}
        {!loading && !error && shown.length > 0 && view === 'list' && (
          <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
            <div className="hidden grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6rem_7rem] gap-4 border-b px-4 py-2.5 text-xs text-muted-foreground lg:grid">
              <span>Name</span>
              <span>Progress</span>
              <span>Health</span>
              <span>Updated</span>
              <span />
            </div>
            {groups.map(([label, icon, items]) =>
              items.length ? (
                <Group key={label} label={label} icon={icon} count={items.length}>
                  {items.map((r) => (
                    <RepoRow
                      key={r.nameWithOwner}
                      repo={r}
                      selected={selected.has(r.nameWithOwner)}
                      pinned={pinned.has(r.nameWithOwner)}
                    />
                  ))}
                </Group>
              ) : null,
            )}
          </div>
        )}
        {!loading && !error && shown.length > 0 && view === 'grid' && (
          <ul className="grid gap-3 p-1 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((r) => (
              <RepoCard
                key={r.nameWithOwner}
                repo={r}
                selected={selected.has(r.nameWithOwner)}
                pinned={pinned.has(r.nameWithOwner)}
              />
            ))}
          </ul>
        )}
        {!loading && !error && (
          <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground">{shown.length} projects</p>
        )}
      </div>
    </AppShell>
  )
}

function Group({
  label,
  icon,
  count,
  children,
}: {
  label: string
  icon: React.ReactNode
  count: number
  children: React.ReactNode
}) {
  return (
    <details open className="group/section">
      <summary className="flex cursor-pointer list-none items-center gap-2 border-b bg-muted/40 px-4 py-2 text-sm font-medium">
        <CaretDownIcon className="size-4 text-muted-foreground transition-transform group-not-open/section:-rotate-90" />
        {icon}
        {label}
        <span className="text-muted-foreground tabular-nums">{count}</span>
      </summary>
      <ul className="divide-y border-b">{children}</ul>
    </details>
  )
}

/** Star that pins a selected project to the top of the list and the sidebar. */
function PinButton({ repo, pinned }: { repo: string; pinned: boolean }) {
  const queryClient = useQueryClient()
  const pin = useMutation({
    mutationFn: () => send(`/api/projects/${repo}`, 'PATCH', { pinned: !pinned }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${repoName(repo)}` : `Pin ${repoName(repo)}`}
      title={pinned ? 'Unpin' : 'Pin to the top'}
      disabled={pin.isPending}
      onClick={() => pin.mutate()}
    >
      <StarIcon weight={pinned ? 'fill' : 'regular'} className={cn(pinned ? 'text-amber-400' : 'text-muted-foreground')} />
    </Button>
  )
}

/** Saves the portfolio's keys in the repo, so its changes show up there by themselves. */
function PortfolioButton({ repo }: { repo: string }) {
  const keys = useConnection().data?.portfolioKeys
  const connect = useMutation({ mutationFn: () => send(`/api/projects/${repo}/portfolio`, 'POST') })
  if (!keys) return null
  const done = connect.isSuccess
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={`${done ? 'Connected' : 'Connect'} ${repoName(repo)} to the portfolio`}
        title={done ? 'Connected to the portfolio' : 'Connect to the portfolio, so its changes show up there'}
        disabled={connect.isPending || done}
        onClick={() => connect.mutate()}
      >
        {done ? (
          <PlugsConnectedIcon weight="fill" className="text-emerald-400" />
        ) : (
          <PlugsIcon className="text-muted-foreground" />
        )}
      </Button>
      {connect.isError && (
        <span role="alert" className="text-xs text-destructive">
          {connect.error.message}
        </span>
      )}
    </>
  )
}

/** Select / Unselect, shared by the list row and the grid card. */
function useToggle(repo: Repo, selected: boolean) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      selected
        ? send(`/api/projects/${repo.nameWithOwner}`, 'DELETE')
        : send('/api/projects', 'POST', { repo: repo.nameWithOwner }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })
}

/** Closed issues out of all issues, as a ring and a percentage. */
function Progress({ repo }: { repo: Repo }) {
  const total = repo.openIssues + repo.closedIssues
  if (total === 0) return <span className="text-xs text-muted-foreground">No issues</span>
  const pct = Math.round((repo.closedIssues / total) * 100)
  const r = 7
  const c = 2 * Math.PI * r
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
      title={`${repo.closedIssues} of ${total} issues closed`}
    >
      <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden="true">
        <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className={pct === 100 ? 'stroke-emerald-400' : 'stroke-brand'}
        />
      </svg>
      {pct}%
    </span>
  )
}

const HEALTH: Record<string, [string, string]> = {
  SUCCESS: ['Passing', 'bg-emerald-400/15 text-emerald-300'],
  FAILURE: ['Failing', 'bg-red-400/15 text-red-300'],
  ERROR: ['Failing', 'bg-red-400/15 text-red-300'],
  PENDING: ['Running', 'bg-amber-400/15 text-amber-300'],
  EXPECTED: ['Waiting', 'bg-amber-400/15 text-amber-300'],
}

/** CI on the default branch's last commit. */
function HealthBadge({ ci }: { ci: string | null }) {
  const [label, style] = (ci && HEALTH[ci]) || ['No CI', 'bg-muted text-muted-foreground']
  return (
    <Badge className={style} title={ci ? `Default branch checks: ${ci.toLowerCase()}` : 'No checks on the default branch'}>
      <span className="size-1.5 rounded-full bg-current" /> {label}
    </Badge>
  )
}

/** Latest version with its downloads, and the package types; both open the Releases tab. */
function PublishedBadges({ repo }: { repo: Repo }) {
  const href = `/projects/${repo.nameWithOwner}?tab=releases`
  const latest = repo.latestRelease
  return (
    <>
      {latest && (
        <a
          href={href}
          title={`Latest release ${latest.tagName}, downloaded ${latest.downloadCount.toLocaleString()} times`}
          className={cn(badgeVariants({ variant: 'outline' }), 'max-w-56')}
        >
          <TagIcon /> <span className="truncate">{latest.tagName}</span>
          <DownloadSimpleIcon className="ml-1 text-muted-foreground" />
          <span className="tabular-nums">{latest.downloadCount.toLocaleString()}</span>
        </a>
      )}
      {repo.packageTypes?.map((type) => (
        <a
          key={type}
          href={href}
          title={`Publishes ${type} packages`}
          className={cn(badgeVariants({ variant: 'outline' }))}
        >
          <PackageIcon /> {type}
        </a>
      ))}
    </>
  )
}

function StatusBadge({ initialized }: { initialized: boolean }) {
  return initialized ? (
    <Badge className="bg-emerald-400/15 text-emerald-300">
      <span className="size-1.5 rounded-full bg-emerald-400" /> Initialized
    </Badge>
  ) : (
    <Badge variant="secondary">
      <span className="size-1.5 rounded-full bg-muted-foreground" /> Not initialized
    </Badge>
  )
}

function RepoRow({ repo, selected, pinned }: { repo: Repo; selected: boolean; pinned: boolean }) {
  const toggle = useToggle(repo, selected)
  const owner = useOwner()

  return (
    <li className="grid items-center gap-x-4 gap-y-2 px-4 py-3 text-sm compact:py-1.5 lg:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6rem_7rem]">
      <div className="flex min-w-0 items-center gap-3">
        <ProjectChip repo={repo.nameWithOwner} />
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <a
              href={`/projects/${repo.nameWithOwner}`}
              title={repo.nameWithOwner}
              className="max-w-full truncate font-medium hover:underline"
            >
              {repoName(repo.nameWithOwner)}
            </a>
            {owner && selected && <PinButton repo={repo.nameWithOwner} pinned={pinned} />}
            {owner && repo.initialized && !repo.isPrivate && <PortfolioButton repo={repo.nameWithOwner} />}
            <PublishedBadges repo={repo} />
          </div>
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            {repo.isPrivate && <LockIcon className="size-3 shrink-0" aria-label="Private" />}
            <span className="truncate">{repo.description ?? 'No description'}</span>
          </p>
        </div>
      </div>
      <Progress repo={repo} />
      <div>
        <HealthBadge ci={repo.ci} />
      </div>
      <span className="text-muted-foreground tabular-nums">{formatDate(repo.updatedAt)}</span>
      <div className="flex justify-end gap-1">
        {!owner ? null : repo.initialized ? (
          <Button
            size="sm"
            variant={selected ? 'outline' : 'default'}
            onClick={() => toggle.mutate()}
            disabled={toggle.isPending}
          >
            {toggle.isPending ? '…' : selected ? 'Unselect' : 'Select'}
          </Button>
        ) : (
          <InitRepo repo={repo.nameWithOwner} pr={repo.initPr} isPrivate={repo.isPrivate} />
        )}
      </div>
      {toggle.isError && (
        <div className="lg:col-span-5">
          <Notice tone="error">{toggle.error.message}</Notice>
        </div>
      )}
    </li>
  )
}

function RepoCard({ repo, selected, pinned }: { repo: Repo; selected: boolean; pinned: boolean }) {
  const toggle = useToggle(repo, selected)
  const owner = useOwner()
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = coverFailed ? null : coverUrl(repo)

  return (
    <li>
      <Card className={cn('h-full gap-0 overflow-hidden py-0', selected && 'ring-2 ring-primary')}>
        <div className="aspect-video bg-muted">
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <ProjectChip repo={repo.nameWithOwner} className="size-12 text-sm" />
            </div>
          )}
        </div>
        <CardContent className="flex flex-1 flex-col gap-2 py-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <a
                href={`/projects/${repo.nameWithOwner}`}
                title={repo.nameWithOwner}
                className="truncate font-medium hover:underline"
              >
                {repoName(repo.nameWithOwner)}
              </a>
              {owner && selected && <PinButton repo={repo.nameWithOwner} pinned={pinned} />}
              {owner && repo.initialized && !repo.isPrivate && <PortfolioButton repo={repo.nameWithOwner} />}
            </div>
          </div>
          {repo.description && <p className="text-sm text-muted-foreground">{repo.description}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge initialized={repo.initialized} />
            <HealthBadge ci={repo.ci} />
            <Progress repo={repo} />
            <PublishedBadges repo={repo} />
          </div>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            Updated {formatDate(repo.updatedAt)}
            {repo.isPrivate && (
              <>
                {' · '}
                <LockIcon className="size-3" /> private
              </>
            )}
          </p>
          {toggle.isError && <Notice tone="error">{toggle.error.message}</Notice>}
        </CardContent>
        {owner && <CardFooter className="gap-2">
          {repo.initialized ? (
            <Button
              className="w-full"
              variant={selected ? 'outline' : 'default'}
              onClick={() => toggle.mutate()}
              disabled={toggle.isPending}
            >
              {toggle.isPending ? '…' : selected ? 'Unselect' : 'Select'}
            </Button>
          ) : (
            <InitRepo repo={repo.nameWithOwner} pr={repo.initPr} isPrivate={repo.isPrivate} />
          )}
        </CardFooter>}
      </Card>
    </li>
  )
}
