import { useQuery } from '@tanstack/react-query'
import {
  ArrowSquareOutIcon,
  GitPullRequestIcon,
  LightbulbIcon,
  LockIcon,
  PlusIcon,
  CircleIcon,
  TagIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, ProjectChip, RefreshButton, StatCard } from '@/components/app-shell'
import { type Issue, IssueRows } from '@/components/issue-row'
import { NewIssueDialog } from '@/components/new-issue'
import { PersonAvatar } from '@/components/person-avatar'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { repoName } from '@/lib/project'

import { getJson } from './api'
import { IdeaForm } from './Ideas'
import { ProjectActivity } from './ProjectActivity'
import { ProjectOverview } from './ProjectOverview'
import { ProjectReleases } from './ProjectReleases'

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
  releases: { tagName: string }[]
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

const date = (iso: string) => new Date(iso).toLocaleDateString()

export default function ProjectPage({ repo }: { repo: string }) {
  const [creating, setCreating] = useState(false)
  const activity = useQuery({
    queryKey: ['activity', repo],
    queryFn: () => getJson<Activity>(`/api/projects/${repo}`),
  })

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href="/projects" className="hover:text-foreground">
            Projects
          </a>{' '}
          / <span className="text-foreground">{repoName(repo)}</span>
        </span>
      }
      actions={
        <>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon /> New issue
          </Button>
          <RefreshButton />
        </>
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
      <NewIssueDialog repo={repo} open={creating} setOpen={setCreating} />
    </AppShell>
  )
}

function Body({ a }: { a: Activity }) {
  const m = a.metadata
  const tabs: [string, string, number?][] = [
    ['overview', 'Overview'],
    ['activity', 'Activity'],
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
          <h1 className="text-2xl font-semibold tracking-tight">{m?.title ?? repoName(a.nameWithOwner)}</h1>
          {m && <Badge variant="secondary">{m.status}</Badge>}
          {m && <Badge variant="outline">{m.type}</Badge>}
          {a.isPrivate && (
            <Badge variant="outline">
              <LockIcon /> private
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
        <StatCard icon={LightbulbIcon} label="Ideas" value={a.openIdeaCount} hint="open" />
        <StatCard icon={CircleIcon} label="Issues" value={a.openIssueCount - a.openIdeaCount} hint="open, without ideas" />
        <StatCard icon={GitPullRequestIcon} label="Pull requests" value={a.openPullRequestCount} hint="open" />
        <StatCard
          icon={TagIcon}
          label="Releases"
          value={a.releaseCount}
          hint={a.releases[0] ? `latest ${a.releases[0].tagName}` : 'none yet'}
        />
      </div>

      <Tabs defaultValue={new URLSearchParams(window.location.search).get('tab') ?? 'overview'} className="rounded-2xl bg-panel p-1 ring-1 ring-border">
        <div className="overflow-x-auto">
          <TabsList variant="line" aria-label="Project activity" className="mb-1 px-2">
            {tabs.map(([value, label, count]) => (
              <TabsTrigger key={value} value={value}>
                {label}
                {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview">
          <ProjectOverview repo={a.nameWithOwner} />
        </TabsContent>
        <TabsContent value="activity">
          <ProjectActivity repo={a.nameWithOwner} />
        </TabsContent>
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
          <ProjectReleases repo={a.nameWithOwner} />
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
      {children} <ArrowSquareOutIcon />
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
      <Card>
        <CardContent>
          <IdeaForm repo={a.nameWithOwner} />
        </CardContent>
      </Card>
      {a.ideas.length === 0 ? (
        <Empty>No ideas yet.</Empty>
      ) : (
        <IssueList
          repo={a.nameWithOwner}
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
      repo={a.nameWithOwner}
      items={issues}
      total={a.openIssueCount - a.openIdeaCount}
      more={`${a.url}/issues`}
      moreLabel="All issues on GitHub"
    />
  )
}

function IssueList({
  repo,
  items,
  total,
  more,
  moreLabel,
}: {
  repo: string
  items: Issue[]
  total: number
  more: string
  moreLabel: string
}) {
  return (
    <List more={more} moreLabel={moreLabel} shown={items.length} total={total}>
      <IssueRows issues={items.map((i) => ({ ...i, repo }))} />
    </List>
  )
}

const CHECK_STYLE: Record<string, string> = {
  SUCCESS: 'bg-emerald-400/15 text-emerald-300',
  FAILURE: 'bg-red-400/15 text-red-300',
  ERROR: 'bg-red-400/15 text-red-300',
  PENDING: 'bg-amber-400/15 text-amber-300',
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
            <GitPullRequestIcon className="size-4 shrink-0 text-emerald-400" />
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
                <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-card bg-brand" />
                <p className="text-sm">
                  <time className="font-mono text-muted-foreground">{p.date}</time>{' '}
                  <span className="font-medium">{p.title}</span>
                </p>
                <a href={img(a, p.path)} target="_blank" rel="noreferrer">
                  <img src={img(a, p.path)} alt={p.title} loading="lazy" className="mt-2 max-h-80 rounded-lg ring-1 ring-border" />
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
                    className="aspect-video w-full rounded-lg bg-muted object-cover ring-1 ring-border transition hover:ring-foreground/30"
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
          {moreLabel} <ArrowSquareOutIcon className="size-3.5" />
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
