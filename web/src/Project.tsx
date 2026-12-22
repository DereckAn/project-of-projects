import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { getJson } from './api'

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
  openPullRequestCount: number
  pullRequests: PullRequest[]
  releaseCount: number
  releases: Release[]
}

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
}

type Issue = {
  number: number
  title: string
  url: string
  updatedAt: string
  author: string | null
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
}

type Release = {
  tagName: string
  name: string | null
  url: string
  publishedAt: string | null
  isPrerelease: boolean
  isDraft: boolean
}

type Tab = 'commits' | 'issues' | 'prs' | 'releases'

const date = (iso: string) => new Date(iso).toLocaleDateString()

export default function ProjectPage({ repo }: { repo: string }) {
  const queryClient = useQueryClient()
  const activity = useQuery({
    queryKey: ['activity', repo],
    queryFn: () => getJson<Activity>(`/api/projects/${repo}`),
  })
  const [tab, setTab] = useState<Tab>('commits')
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
    <main className="mx-auto max-w-6xl p-8 font-sans">
      <div className="flex items-center justify-between">
        <a href="/" className="text-sm text-gray-500 hover:underline">
          ← All projects
        </a>
        <button
          onClick={refresh}
          disabled={refreshing}
          className="rounded border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-40"
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {activity.isPending && <p className="mt-6 text-gray-500">Loading {repo}…</p>}
      {activity.isError && (
        <p className="mt-6 whitespace-pre-wrap text-red-600">{activity.error.message}</p>
      )}
      {activity.data && <Body a={activity.data} tab={tab} setTab={setTab} />}
    </main>
  )
}

function Body({ a, tab, setTab }: { a: Activity; tab: Tab; setTab: (t: Tab) => void }) {
  const m = a.metadata
  const tabs: [Tab, string, number][] = [
    ['commits', 'Commits', a.commits.length],
    ['issues', 'Issues', a.openIssueCount],
    ['prs', 'Pull requests', a.openPullRequestCount],
    ['releases', 'Releases', a.releaseCount],
  ]

  return (
    <>
      <header className="mt-4 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{m?.title ?? a.nameWithOwner.split('/')[1]}</h1>
          {m && <Badge>{m.status}</Badge>}
          {m && <Badge>{m.type}</Badge>}
          {a.isPrivate && <Badge>private</Badge>}
        </div>
        {a.description && <p className="mt-1 text-gray-600">{a.description}</p>}
        {m && (
          <p className="mt-2 flex flex-wrap gap-1.5">
            <span className="text-sm text-gray-500">{m.category} ·</span>
            {m.technologies.map((t) => (
              <span key={t} className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                {t}
              </span>
            ))}
          </p>
        )}
        {a.metadataError && <p className="mt-2 text-sm text-amber-700">{a.metadataError}</p>}
        <p className="mt-3 flex gap-4 text-sm">
          <a href={a.url} target="_blank" rel="noreferrer" className="text-gray-700 hover:underline">
            {a.nameWithOwner} on GitHub ↗
          </a>
          {m?.demo && (
            <a href={m.demo} target="_blank" rel="noreferrer" className="text-gray-700 hover:underline">
              Demo ↗
            </a>
          )}
        </p>
      </header>

      <div role="tablist" className="mb-4 flex gap-1 border-b border-gray-200">
        {tabs.map(([key, label, count]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              tab === key
                ? 'border-gray-900 font-medium text-gray-900'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            {label} <span className="opacity-60">{count}</span>
          </button>
        ))}
      </div>

      {tab === 'commits' && <Commits a={a} />}
      {tab === 'issues' && <Issues a={a} />}
      {tab === 'prs' && <PullRequests a={a} />}
      {tab === 'releases' && <Releases a={a} />}
    </>
  )
}

function Commits({ a }: { a: Activity }) {
  if (a.commits.length === 0) return <Empty>No commits yet.</Empty>
  return (
    <List more={`${a.url}/commits`} moreLabel="Full history on GitHub">
      {a.commits.map((c) => (
        <Row key={c.oid}>
          <a href={`/projects/${a.nameWithOwner}/commits/${c.oid}`} className="flex-1 hover:underline">
            {c.headline}
          </a>
          <Meta>
            <code>{c.oid.slice(0, 7)}</code> · {c.author ?? 'unknown'} · {date(c.committedDate)}
          </Meta>
          <span className="w-24 shrink-0 text-right font-mono text-xs">
            <span className="text-green-700">+{c.additions}</span>{' '}
            <span className="text-red-700">−{c.deletions}</span>
          </span>
        </Row>
      ))}
    </List>
  )
}

function Issues({ a }: { a: Activity }) {
  if (a.issues.length === 0) return <Empty>No open issues.</Empty>
  return (
    <List more={`${a.url}/issues`} moreLabel="All issues on GitHub" shown={a.issues.length} total={a.openIssueCount}>
      {a.issues.map((i) => (
        <Row key={i.number}>
          <span className="flex flex-1 flex-wrap items-center gap-1.5">
            <External href={i.url}>
              #{i.number} {i.title}
            </External>
            {i.labels.map((l) => (
              <span
                key={l.name}
                className="rounded-full border px-2 text-xs"
                style={{ borderColor: `#${l.color}`, backgroundColor: `#${l.color}22` }}
              >
                {l.name}
              </span>
            ))}
          </span>
          <Meta>
            {i.author ?? 'unknown'} · updated {date(i.updatedAt)}
          </Meta>
        </Row>
      ))}
    </List>
  )
}

const CHECK_STYLE: Record<string, string> = {
  SUCCESS: 'bg-green-100 text-green-800',
  FAILURE: 'bg-red-100 text-red-800',
  ERROR: 'bg-red-100 text-red-800',
  PENDING: 'bg-amber-100 text-amber-800',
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
          <span className="flex flex-1 flex-wrap items-center gap-1.5">
            <External href={p.url}>
              #{p.number} {p.title}
            </External>
            {p.isDraft && <Badge>draft</Badge>}
            {p.reviewDecision && <Badge>{p.reviewDecision.toLowerCase().replace('_', ' ')}</Badge>}
            {p.checks && (
              <span className={`rounded px-2 py-0.5 text-xs ${CHECK_STYLE[p.checks] ?? 'bg-gray-100 text-gray-700'}`}>
                checks {p.checks.toLowerCase()}
              </span>
            )}
          </span>
          <Meta>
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
          <span className="flex flex-1 items-center gap-1.5">
            <External href={r.url}>{r.name || r.tagName}</External>
            {r.name && r.name !== r.tagName && <code className="text-xs text-gray-500">{r.tagName}</code>}
            {r.isPrerelease && <Badge>pre-release</Badge>}
            {r.isDraft && <Badge>draft</Badge>}
          </span>
          <Meta>{r.publishedAt ? date(r.publishedAt) : 'unpublished'}</Meta>
        </Row>
      ))}
    </List>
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
    <>
      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">{children}</ul>
      <p className="mt-3 text-sm text-gray-500">
        {shown !== undefined && total !== undefined && shown < total && `Showing ${shown} of ${total}. `}
        <a href={more} target="_blank" rel="noreferrer" className="hover:underline">
          {moreLabel} ↗
        </a>
      </p>
    </>
  )
}

function Row({ children }: { children: React.ReactNode }) {
  return <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">{children}</li>
}

function Meta({ children }: { children: React.ReactNode }) {
  return <span className="text-xs text-gray-500">{children}</span>
}

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
      {children}
    </a>
  )
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{children}</span>
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-sm text-gray-500">{children}</p>
}
