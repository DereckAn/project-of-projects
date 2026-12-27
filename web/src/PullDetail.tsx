import { useQuery } from '@tanstack/react-query'
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  MinusCircleIcon,
  WarningIcon,
  XCircleIcon,
} from '@phosphor-icons/react'

import { Activity, type TimelineItem } from '@/components/activity'
import { AppShell, Notice, ProjectChip, RefreshButton } from '@/components/app-shell'
import { type FileDiff, FileDiffs, Stat } from '@/components/file-diff'
import { type Issue, LabelBadge } from '@/components/issue-row'
import { type IssueLink, LinkedIssue } from '@/components/linked-issue'
import { Markdown } from '@/components/markdown'
import { PersonAvatar } from '@/components/person-avatar'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { dueDate } from '@/lib/calendar'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

import { getJson, useNow } from './api'

// Matches pulls::PullDetail in crates/core.
type PullDetail = Issue & {
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  createdAt: string
  bodyHtml: string
  milestone: { title: string; url: string; dueOn: string | null } | null
  base: string
  head: string
  commits: number
  changedFiles: number
  additions: number
  deletions: number
  conflicts: boolean
  reviewers: { login: string; avatarUrl: string | null; state: string }[]
  closes: IssueLink[]
  checks: Check[]
  checkCount: number
  timeline: TimelineItem[]
}

type Check = {
  name: string
  workflow: string | null
  result: 'passed' | 'failed' | 'pending' | 'skipped'
  url: string | null
}

/** /projects/{owner}/{repo}/pulls/{number} */
export default function PullDetailPage({ repo, number }: { repo: string; number: number }) {
  const pull = useQuery({
    queryKey: ['pull', repo, number],
    queryFn: () => getJson<PullDetail>(`/api/projects/${repo}/pulls/${number}`),
  })

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href={`/projects/${repo}?tab=prs`} className="hover:text-foreground">
            {repoName(repo)}
          </a>{' '}
          / <span className="font-mono text-foreground">#{number}</span>
        </span>
      }
      actions={<RefreshButton />}
    >
      {pull.isPending && (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      )}
      {pull.isError && <Notice tone="error">{pull.error.message}</Notice>}
      {pull.data && <Detail repo={repo} p={pull.data} />}
    </AppShell>
  )
}

function Detail({ repo, p }: { repo: string; p: PullDetail }) {
  const now = useNow(60_000)
  const tab = new URLSearchParams(window.location.search).get('tab') === 'files' ? 'files' : 'conversation'

  return (
    <>
      <header className="mb-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <a href={`/projects/${repo}`} className="flex items-center gap-1.5 hover:text-foreground">
            <ProjectChip repo={repo} className="size-5 rounded-[6px] text-[8px]" /> {repoName(repo)}
          </a>
          <a href={p.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'ghost' })}>
            <ArrowSquareOutIcon /> Open on GitHub
          </a>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {p.title} <span className="font-normal text-muted-foreground">#{p.number}</span>
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
          <StateBadge p={p} />
          <span className="min-w-0 break-words">
            {p.author ?? 'unknown'} opened {timeAgo(new Date(p.createdAt).getTime(), now)} · {p.commits}{' '}
            {p.commits === 1 ? 'commit' : 'commits'} from <Branch>{p.head}</Branch> into <Branch>{p.base}</Branch>
          </span>
        </div>
      </header>
      <Tabs defaultValue={tab}>
        <TabsList variant="line" aria-label="Pull request" className="mb-2">
          <TabsTrigger value="conversation">Conversation</TabsTrigger>
          <TabsTrigger value="files">
            Files changed <span className="text-muted-foreground tabular-nums">{p.changedFiles}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent
          value="conversation"
          className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
        >
          <div className="flex min-w-0 flex-col gap-4">
            <section aria-label="Description" className="rounded-2xl border bg-card p-5">
              {p.bodyHtml ? (
                <Markdown html={p.bodyHtml} />
              ) : (
                <p className="text-sm text-muted-foreground">No description.</p>
              )}
            </section>
            <Checks p={p} />
            <Activity items={p.timeline} />
          </div>
          <Properties p={p} />
        </TabsContent>
        <TabsContent value="files">
          <Files repo={repo} p={p} />
        </TabsContent>
      </Tabs>
    </>
  )
}

function Branch({ children }: { children: string }) {
  return <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs break-all">{children}</code>
}

function StateBadge({ p }: { p: PullDetail }) {
  const [label, Icon, color] =
    p.state === 'MERGED'
      ? (['Merged', GitMergeIcon, 'bg-violet-400/15 text-violet-400'] as const)
      : p.state === 'CLOSED'
        ? (['Closed', GitPullRequestIcon, 'bg-red-400/15 text-red-300'] as const)
        : p.isDraft
          ? (['Draft', GitPullRequestIcon, 'bg-muted text-muted-foreground'] as const)
          : (['Open', GitPullRequestIcon, 'bg-emerald-400/15 text-emerald-300'] as const)
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', color)}>
      <Icon className="size-3.5" /> {label}
    </span>
  )
}

// Also the order they're listed in.
const RESULTS = {
  failed: [XCircleIcon, 'text-red-400'],
  pending: [CircleDashedIcon, 'text-amber-400'],
  passed: [CheckCircleIcon, 'text-emerald-400'],
  skipped: [MinusCircleIcon, 'text-muted-foreground'],
} as const
const ORDER = Object.keys(RESULTS) as Check['result'][]

function Checks({ p }: { p: PullDetail }) {
  if (p.checks.length === 0 && !p.conflicts) return null
  const summary = ORDER.map((r) => [p.checks.filter((c) => c.result === r).length, r] as const)
    .filter(([count]) => count > 0)
    .map(([count, r]) => `${count} ${r}`)
    .join(', ')
  const missing = p.checkCount - p.checks.length

  return (
    <section aria-label="Checks" className="rounded-2xl border bg-card p-5">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[14px] leading-[22px] font-semibold">Checks</h2>
        <span className="text-xs text-muted-foreground">{summary}</span>
      </header>
      {p.conflicts && (
        <p className="mb-2 flex items-center gap-2.5 text-sm text-amber-400">
          <WarningIcon weight="fill" className="size-4 shrink-0" /> It has conflicts with {p.base}, so it can't be
          merged yet.
        </p>
      )}
      <ul className="-mx-2">
        {p.checks
          .toSorted((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result))
          .map((c, i) => {
            const [Icon, color] = RESULTS[c.result]
            return (
              <li key={i} className="flex min-h-9 items-center gap-2.5 px-2 py-1 text-sm">
                <Icon weight="fill" className={cn('size-4 shrink-0', color)} aria-label={c.result} />
                <span className="min-w-0 break-words">
                  {c.workflow && <span className="text-muted-foreground">{c.workflow} / </span>}
                  {c.name}
                </span>
                {c.url && (
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Details of ${c.name}`}
                    className="ml-auto shrink-0 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Details
                  </a>
                )}
              </li>
            )
          })}
      </ul>
      {missing > 0 && (
        <a
          href={`${p.url}/checks`}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-muted-foreground hover:underline"
        >
          {missing} more on GitHub
        </a>
      )}
    </section>
  )
}

const REVIEW_STATES: Record<string, [string, string]> = {
  APPROVED: ['Approved', 'text-emerald-400'],
  CHANGES_REQUESTED: ['Asked for changes', 'text-red-400'],
  COMMENTED: ['Commented', 'text-muted-foreground'],
  DISMISSED: ['Dismissed', 'text-muted-foreground'],
  REQUESTED: ['Waiting', 'text-amber-400'],
}

function Properties({ p }: { p: PullDetail }) {
  return (
    <aside aria-label="Properties" className="order-first rounded-2xl border bg-panel p-1 lg:sticky lg:top-17 lg:order-none">
      <header className="flex items-center justify-between px-3 pt-1.5 pb-2">
        <h2 className="text-sm font-semibold">Properties</h2>
        <span className="font-mono text-xs text-muted-foreground">#{p.number}</span>
      </header>
      <dl className="flex flex-col gap-1 rounded-[14px] bg-card p-3 text-sm">
        <Row name="Reviewers">
          {p.reviewers.map((r) => {
            const [label, color] = REVIEW_STATES[r.state] ?? [r.state, 'text-muted-foreground']
            return (
              <span key={r.login} className="flex w-full items-center gap-1.5">
                <PersonAvatar login={r.login} avatarUrl={r.avatarUrl} className="size-[18px]!" />
                <span className="truncate">{r.login}</span>
                <span className={cn('ml-auto shrink-0 text-xs', color)}>{label}</span>
              </span>
            )
          })}
        </Row>
        <Row name="Assignees">
          {p.assignees.map((a) => (
            <span key={a.login} className="flex items-center gap-1.5">
              <PersonAvatar login={a.login} avatarUrl={a.avatarUrl} className="size-[18px]!" /> {a.login}
            </span>
          ))}
        </Row>
        <Row name="Labels">
          {p.labels.map((l) => (
            <LabelBadge key={l.name} label={l} />
          ))}
        </Row>
        <Row name="Milestone">
          {p.milestone && (
            <a href={p.milestone.url} target="_blank" rel="noreferrer" className="hover:underline">
              {p.milestone.title}
              {p.milestone.dueOn && (
                <span className="block text-xs text-muted-foreground">due {dueDate(p.milestone.dueOn)}</span>
              )}
            </a>
          )}
        </Row>
        <Row name="Closes">
          {p.closes.map((i) => (
            <LinkedIssue key={i.url} link={i} />
          ))}
        </Row>
        <Row name="Changes">
          <Stat add={p.additions} del={p.deletions} />
        </Row>
      </dl>
    </aside>
  )
}

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  const empty = !children || (Array.isArray(children) && children.length === 0)
  return (
    <div className="flex min-h-9 gap-2 py-2">
      <dt className="w-19 shrink-0 text-xs leading-5 text-muted-foreground">{name}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {empty ? <span className="text-subtle">None</span> : children}
      </dd>
    </div>
  )
}

/** Loaded when the tab is opened. */
function Files({ repo, p }: { repo: string; p: PullDetail }) {
  const files = useQuery({
    queryKey: ['pull-files', repo, p.number],
    queryFn: () => getJson<FileDiff[]>(`/api/projects/${repo}/pulls/${p.number}/files`),
  })
  if (files.isPending) return <Skeleton className="h-80 rounded-2xl" />
  if (files.isError) return <Notice tone="error">{files.error.message}</Notice>
  const missing = p.changedFiles - files.data.length
  return (
    <>
      <p className="mb-3 text-muted-foreground">
        {p.changedFiles} {p.changedFiles === 1 ? 'file' : 'files'} <Stat add={p.additions} del={p.deletions} />
      </p>
      <FileDiffs files={files.data} />
      {missing > 0 && (
        <p className="mt-4 text-muted-foreground">
          <a href={`${p.url}/files`} target="_blank" rel="noreferrer" className="hover:underline">
            {missing} more on GitHub
          </a>
        </p>
      )}
    </>
  )
}
