import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleDot, ExternalLink, GitPullRequest, Lightbulb, Lock, RefreshCw, Tag } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice, ProjectChip, StatCard } from '@/components/app-shell'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson } from './api'
import { IdeaForm } from './Ideas'

// Matches activity::Activity in crates/core.
type Activity = {
  nameWithOwner: string
  description: string | null
  url: string
  isPrivate: boolean
  defaultBranch: string | null
  metadata: Metadata | null
  metadataError: string | null
  commits: Commit[]
  openIssueCount: number
  issues: Issue[]
  openIdeaCount: number
  ideas: Issue[]
  openPullRequestCount: number
  pullRequests: PullRequest[]
  releaseCount: number
  releases: Release[]
  images: string[]
  progress: ProgressImage[]
}

type ProgressImage = { date: string; title: string; path: string }

type Metadata = {
  title: string
  category: string
  type: 'featured' | 'small'
  status: 'active' | 'archived' | 'in-progress'
  technologies: string[]
  demo: string | null
}

type Commit = {
  oid: string
  headline: string
  committedDate: string
  additions: number
  deletions: number
  url: string
  author: string | null
  authorAvatar: string | null
}

type Issue = {
  number: number
  title: string
  url: string
  updatedAt: string
  author: string | null
  authorAvatar: string | null
  assignees: { login: string; avatarUrl: string }[]
  labels: { name: string; color: string }[]
}

type PullRequest = {
  number: number
  title: string
  url: string
  updatedAt: string
  isDraft: boolean
  reviewDecision: string | null
  checks: string | null
  author: string | null
  authorAvatar: string | null
}

type Release = {
  tagName: string
  name: string | null
  url: string
  publishedAt: string | null
  isPrerelease: boolean
  isDraft: boolean
}

const date = (iso: string) => new Date(iso).toLocaleDateString()

export default function ProjectPage({ repo }: { repo: string }) {
  const queryClient = useQueryClient()
  const activity = useQuery({
    queryKey: ['activity', repo],
    queryFn: () => getJson<Activity>(`/api/projects/${repo}`),
  })
  const [refreshing, setRefreshing] = useState(false)

  async function refresh() {
    setRefreshing(true)
    try {
      queryClient.setQueryData(
        ['activity', repo],
        await getJson<Activity>(`/api/projects/${repo}?refresh=1`),
      )
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href="/" className="hover:text-foreground">
            Projects
          </a>{' '}
          / <span className="text-foreground">{repoName(repo)}</span>
        </span>
      }
      actions={
        <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
          <RefreshCw className={cn(refreshing && 'animate-spin')} />
          {refreshing ? 'Refreshing' : 'Refresh'}
        </Button>
      }
    >
      {activity.isPending && (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-96" />
          <Skeleton className="mt-6 h-64 w-full rounded-xl" />
        </div>
      )}
      {activity.isError && (
        <Notice tone="error">{activity.error.message}</Notice>
      )}
      {activity.data && <Body a={activity.data} />}
    </AppShell>
  )
}

function Body({ a }: { a: Activity }) {
  const m = a.metadata
  const tabs: [string, string, number][] = [
    ['commits', 'Commits', a.commits.length],
    ['ideas', 'Ideas', a.openIdeaCount],
    ['issues', 'Issues', a.openIssueCount - a.openIdeaCount],
    ['prs', 'Pull requests', a.openPullRequestCount],
    ['releases', 'Releases', a.releaseCount],
    ['images', 'Images', a.images.length + a.progress.length],
  ]

  return (
    <>
      <header className="mb-6 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <ProjectChip repo={a.nameWithOwner} className="h-10 w-12 text-xs" />
          <h1 className="text-3xl font-semibold tracking-tight">{m?.title ?? repoName(a.nameWithOwner)}</h1>
          {m && <Badge variant="secondary">{m.status}</Badge>}
          {m && <Badge variant="outline">{m.type}</Badge>}
          {a.isPrivate && (
            <Badge variant="outline">
              <Lock /> private
            </Badge>
          )}
        </div>
        {a.description && <p className="text-muted-foreground">{a.description}</p>}
        {m && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-muted-foreground">{m.category}</span>
            {m.technologies.map((t) => (
              <Badge key={t} variant="secondary" className="font-normal">
                {t}
              </Badge>
            ))}
          </div>
        )}
        {a.metadataError && <p className="text-sm text-amber-400">{a.metadataError}</p>}
        <div className="mt-1 flex gap-2">
          <ExternalButton href={a.url}>{a.nameWithOwner}</ExternalButton>
          {m?.demo && <ExternalButton href={m.demo}>Demo</ExternalButton>}
        </div>
      </header>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Lightbulb} label="Ideas" value={a.openIdeaCount} hint="open" />
        <StatCard icon={CircleDot} label="Issues" value={a.openIssueCount - a.openIdeaCount} hint="open, without ideas" />
        <StatCard icon={GitPullRequest} label="Pull requests" value={a.openPullRequestCount} hint="open" />
        <StatCard
          icon={Tag}
          label="Releases"
          value={a.releaseCount}
          hint={a.releases[0] ? `latest ${a.releases[0].tagName}` : 'none yet'}
        />
      </div>

      <Tabs defaultValue={new URLSearchParams(window.location.search).get('tab') ?? 'commits'} className="rounded-xl bg-muted/30 p-2 ring-1 ring-foreground/10">
        <TabsList variant="line" aria-label="Project activity" className="mb-1 px-2">
          {tabs.map(([value, label, count]) => (
            <TabsTrigger key={value} value={value}>
              {label}
              <span className="text-muted-foreground tabular-nums">{count}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="commits">
          <Commits a={a} />
        </TabsContent>
        <TabsContent value="ideas">
          <Ideas a={a} />
        </TabsContent>
        <TabsContent value="issues">
          <Issues a={a} />
        </TabsContent>
        <TabsContent value="prs">
          <PullRequests a={a} />
        </TabsContent>
        <TabsContent value="releases">
          <Releases a={a} />
        </TabsContent>
        <TabsContent value="images">
          <Images a={a} />
        </TabsContent>
      </Tabs>
    </>
  )
}

function ExternalButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
      {children} <ExternalLink />
    </a>
  )
}

function Commits({ a }: { a: Activity }) {
  if (a.commits.length === 0) return <Empty>No commits yet.</Empty>
  return (
    <List more={`${a.url}/commits`} moreLabel="Full history on GitHub">
      {a.commits.map((c) => (
        <Row key={c.oid}>
          <a href={`/projects/${a.nameWithOwner}/commits/${c.oid}`} className="min-w-0 flex-1 truncate hover:underline">
            {c.headline}
          </a>
          <Meta>
            <code className="font-mono">{c.oid.slice(0, 7)}</code>
            <PersonAvatar login={c.author} avatarUrl={c.authorAvatar} className="mx-0.5 inline-flex align-middle" />
            {c.author ?? 'unknown'} · {date(c.committedDate)}
          </Meta>
          <Stat add={c.additions} del={c.deletions} />
        </Row>
      ))}
    </List>
  )
}

function Ideas({ a }: { a: Activity }) {
  return (
    <div className="flex flex-col gap-4">
      <IdeaForm repo={a.nameWithOwner} />
      {a.ideas.length === 0 ? (
        <Empty>No ideas yet.</Empty>
      ) : (
        <IssueList
          items={a.ideas}
          total={a.openIdeaCount}
          more={`${a.url}/issues?q=is%3Aissue+is%3Aopen+label%3Aidea`}
          moreLabel="All ideas on GitHub"
        />
      )}
    </div>
  )
}

/** Open issues other than ideas (those have their own tab). */
function Issues({ a }: { a: Activity }) {
  const issues = a.issues.filter((i) => !i.labels.some((l) => l.name === 'idea'))
  if (issues.length === 0) return <Empty>No open issues.</Empty>
  return (
    <IssueList
      items={issues}
      total={a.openIssueCount - a.openIdeaCount}
      more={`${a.url}/issues`}
      moreLabel="All issues on GitHub"
    />
  )
}

function IssueList({
  items,
  total,
  more,
  moreLabel,
}: {
  items: Issue[]
  total: number
  more: string
  moreLabel: string
}) {
  return (
    <List more={more} moreLabel={moreLabel} shown={items.length} total={total}>
      {items.map((i) => (
        <Row key={i.number}>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <CircleDot className="size-4 shrink-0 text-emerald-400" />
            <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">#{i.number}</span>
            <External href={i.url}>{i.title}</External>
            {i.labels.map((l) => (
              <Badge key={l.name} variant="outline" className="rounded-full font-normal text-muted-foreground">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: `#${l.color}` }} />
                {l.name}
              </Badge>
            ))}
          </span>
          <Meta>
            <PersonAvatar login={i.author} avatarUrl={i.authorAvatar} className="mr-1 inline-flex align-middle" />
            {i.author ?? 'unknown'} · updated {date(i.updatedAt)}
          </Meta>
          <PeopleAvatars people={i.assignees} />
        </Row>
      ))}
    </List>
  )
}

const CHECK_STYLE: Record<string, string> = {
  SUCCESS: 'bg-emerald-500/15 text-emerald-400',
  FAILURE: 'bg-red-500/15 text-red-400',
  ERROR: 'bg-red-500/15 text-red-400',
  PENDING: 'bg-amber-500/15 text-amber-400',
}

function PullRequests({ a }: { a: Activity }) {
  if (a.pullRequests.length === 0) return <Empty>No open pull requests.</Empty>
  return (
    <List
      more={`${a.url}/pulls`}
      moreLabel="All pull requests on GitHub"
      shown={a.pullRequests.length}
      total={a.openPullRequestCount}
    >
      {a.pullRequests.map((p) => (
        <Row key={p.number}>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <GitPullRequest className="size-4 shrink-0 text-emerald-400" />
            <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">#{p.number}</span>
            <External href={p.url}>{p.title}</External>
            {p.isDraft && <Badge variant="outline">draft</Badge>}
            {p.reviewDecision && (
              <Badge variant="secondary">{p.reviewDecision.toLowerCase().replace('_', ' ')}</Badge>
            )}
            {p.checks && (
              <Badge className={CHECK_STYLE[p.checks] ?? 'bg-muted text-muted-foreground'}>
                checks {p.checks.toLowerCase()}
              </Badge>
            )}
          </span>
          <Meta>
            <PersonAvatar login={p.author} avatarUrl={p.authorAvatar} className="mr-1 inline-flex align-middle" />
            {p.author ?? 'unknown'} · updated {date(p.updatedAt)}
          </Meta>
        </Row>
      ))}
    </List>
  )
}

function Releases({ a }: { a: Activity }) {
  if (a.releases.length === 0) return <Empty>No releases.</Empty>
  return (
    <List more={`${a.url}/releases`} moreLabel="All releases on GitHub" shown={a.releases.length} total={a.releaseCount}>
      {a.releases.map((r) => (
        <Row key={r.tagName}>
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <External href={r.url}>{r.name || r.tagName}</External>
            {r.name && r.name !== r.tagName && <code className="font-mono text-xs text-muted-foreground">{r.tagName}</code>}
            {r.isPrerelease && <Badge variant="outline">pre-release</Badge>}
            {r.isDraft && <Badge variant="outline">draft</Badge>}
          </span>
          <Meta>{r.publishedAt ? date(r.publishedAt) : 'unpublished'}</Meta>
        </Row>
      ))}
    </List>
  )
}

const img = (a: Activity, path: string) => `/api/img/${a.nameWithOwner}/${path}`

function Images({ a }: { a: Activity }) {
  if (a.images.length === 0 && a.progress.length === 0) {
    return <Empty>No images in proj-images/.</Empty>
  }
  return (
    <div className="flex flex-col gap-8">
      {a.progress.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">Progress</h2>
          <ol className="relative ml-2 border-l">
            {a.progress.map((p) => (
              <li key={p.path} className="mb-6 ml-6">
                <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-background bg-primary" />
                <p className="text-sm">
                  <time className="font-mono text-muted-foreground">{p.date}</time>{' '}
                  <span className="font-medium">{p.title}</span>
                </p>
                <a href={img(a, p.path)} target="_blank" rel="noreferrer">
                  <img src={img(a, p.path)} alt={p.title} loading="lazy" className="mt-2 max-h-80 rounded-lg ring-1 ring-foreground/10" />
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
      {a.images.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">Gallery</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {a.images.map((path) => (
              <li key={path}>
                <a href={img(a, path)} target="_blank" rel="noreferrer" title={path}>
                  <img
                    src={img(a, path)}
                    alt={path.split('/').pop()}
                    loading="lazy"
                    className="aspect-video w-full rounded-lg bg-muted object-cover ring-1 ring-foreground/10 transition hover:ring-foreground/30"
                  />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function List({
  children,
  more,
  moreLabel,
  shown,
  total,
}: {
  children: React.ReactNode
  more: string
  moreLabel: string
  shown?: number
  total?: number
}) {
  return (
    <div className="flex flex-col gap-3">
      <Card className="gap-0 py-0">
        <ul className="divide-y">{children}</ul>
      </Card>
      <p className="text-sm text-muted-foreground">
        {shown !== undefined && total !== undefined && shown < total && `Showing ${shown} of ${total}. `}
        <a href={more} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
          {moreLabel} <ExternalLink className="size-3.5" />
        </a>
      </p>
    </div>
  )
}

function Row({ children }: { children: React.ReactNode }) {
  return <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">{children}</li>
}

function Meta({ children }: { children: React.ReactNode }) {
  return <span className="text-xs text-muted-foreground">{children}</span>
}

function Stat({ add, del }: { add: number; del: number }) {
  return (
    <span className="w-24 shrink-0 text-right font-mono text-xs">
      <span className="text-emerald-400">+{add}</span> <span className="text-red-400">−{del}</span>
    </span>
  )
}

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
      {children}
    </a>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-sm text-muted-foreground">{children}</p>
}
