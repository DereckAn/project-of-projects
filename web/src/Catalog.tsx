import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Lock, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice } from '@/components/app-shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { getJson, send } from './api'

// Matches gh::Repo in crates/core.
type Repo = {
  nameWithOwner: string
  description: string | null
  updatedAt: string
  isPrivate: boolean
  initialized: boolean
  cover: string | null
}

// Matches GET /api/projects.
type Project = { repo: string; added: string; pinned: boolean }

type Filter = 'all' | 'selected' | 'uninitialized'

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

export default function Catalog() {
  const repos = useQuery({ queryKey: ['repos'], queryFn: () => getJson<Repo[]>('/api/repos') })
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => getJson<Project[]>('/api/projects'),
  })
  const [filter, setFilter] = useState<Filter>('all')
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  // Bypasses the server's GitHub cache, then shows the fresh list.
  async function refresh() {
    setRefreshing(true)
    try {
      queryClient.setQueryData(['repos'], await getJson<Repo[]>('/api/repos?refresh=1'))
    } finally {
      setRefreshing(false)
    }
  }

  const selected = new Set(projects.data?.map((p) => p.repo))
  const all = repos.data ?? []
  const counts: Record<Filter, number> = {
    all: all.length,
    selected: all.filter((r) => selected.has(r.nameWithOwner)).length,
    uninitialized: all.filter((r) => !r.initialized).length,
  }
  const shown = all.filter((r) =>
    filter === 'selected'
      ? selected.has(r.nameWithOwner)
      : filter === 'uninitialized'
        ? !r.initialized
        : true,
  )
  const error = repos.error ?? projects.error
  const loading = repos.isPending || projects.isPending

  return (
    <AppShell
      actions={
        <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
          <RefreshCw className={cn(refreshing && 'animate-spin')} />
          {refreshing ? 'Refreshing' : 'Refresh'}
        </Button>
      }
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">
            Pick the repos that belong in the dashboard. Only initialized repos can be selected.
          </p>
        </div>
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Filter repos">
          {FILTERS.map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={filter === key ? 'secondary' : 'ghost'}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={cn(filter === key && 'bg-background shadow-sm')}
            >
              {label}
              <span className="text-muted-foreground tabular-nums">{counts[key]}</span>
            </Button>
          ))}
        </div>
      </div>

      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading repos">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </ul>
      )}
      {!loading && !error && shown.length === 0 && <Notice>Nothing here.</Notice>}
      {!loading && !error && (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((r) => (
            <RepoCard key={r.nameWithOwner} repo={r} selected={selected.has(r.nameWithOwner)} />
          ))}
        </ul>
      )}
    </AppShell>
  )
}

function RepoCard({ repo, selected }: { repo: Repo; selected: boolean }) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: () =>
      selected
        ? send(`/api/projects/${repo.nameWithOwner}`, 'DELETE')
        : send('/api/projects', 'POST', { repo: repo.nameWithOwner }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = coverFailed ? null : coverUrl(repo)
  const name = repo.nameWithOwner.split('/')[1]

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
            <div className="flex h-full items-center justify-center text-3xl font-semibold text-muted-foreground/40">
              {name.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>
        <CardContent className="flex flex-1 flex-col gap-2 py-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-medium break-all">
              <a href={`/projects/${repo.nameWithOwner}`} className="hover:underline">
                {name}
              </a>
            </h2>
            {repo.initialized ? (
              <Badge className="shrink-0 bg-emerald-500/15 text-emerald-400">Initialized</Badge>
            ) : (
              <Badge variant="secondary" className="shrink-0">
                Not initialized
              </Badge>
            )}
          </div>
          {repo.description && <p className="text-sm text-muted-foreground">{repo.description}</p>}
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            Updated {new Date(repo.updatedAt).toLocaleDateString()}
            {repo.isPrivate && (
              <>
                {' · '}
                <Lock className="size-3" /> private
              </>
            )}
          </p>
          {!repo.initialized && <InitCommand repo={repo.nameWithOwner} />}
          {toggle.isError && <Notice tone="error">{toggle.error.message}</Notice>}
        </CardContent>
        <CardFooter>
          <Button
            className="w-full"
            variant={selected ? 'outline' : 'default'}
            onClick={() => toggle.mutate()}
            disabled={!repo.initialized || toggle.isPending}
            title={repo.initialized ? undefined : 'Run the init command first'}
          >
            {toggle.isPending ? '…' : selected ? 'Unselect' : 'Select'}
          </Button>
        </CardFooter>
      </Card>
    </li>
  )
}

function InitCommand({ repo }: { repo: string }) {
  const [copied, setCopied] = useState(false)
  const command = `gh repo clone ${repo} && cd ${repo.split('/')[1]} && bunx da-proj --init`

  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/50 py-1 pr-1 pl-2">
      <code className="flex-1 truncate font-mono text-xs text-muted-foreground" title={command}>
        {command}
      </code>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={copied ? 'Copied' : 'Copy init command'}
        onClick={async () => {
          await navigator.clipboard.writeText(command)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}
