import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowCounterClockwiseIcon,
  ArrowDownIcon,
  ArrowSquareOutIcon,
  ArrowUpIcon,
  CaretRightIcon,
  CheckIcon,
  type Icon,
  LinkIcon,
  PaperPlaneRightIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { Activity, type TimelineItem } from '@/components/activity'
import { AppShell, Notice, ProjectChip, RefreshButton } from '@/components/app-shell'
import { CopyButton } from '@/components/copy-button'
import { IssueProperties } from '@/components/issue-properties'
import { type Issue } from '@/components/issue-row'
import { type IssueLink } from '@/components/linked-issue'
import { Markdown } from '@/components/markdown'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { type Milestone } from '@/components/property'
import { type Status, StatusIcon } from '@/components/status-icon'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { issueHref, listPosition, rememberList } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, send, useMe, useOwner } from './api'

type SubIssue = IssueLink & { status: Status; assignees: Issue['assignees'] }

// Matches issues::IssueDetail in crates/core.
type IssueDetail = Issue & {
  status: Status
  state: 'OPEN' | 'CLOSED'
  stateReason: string | null
  createdAt: string
  bodyHtml: string
  milestone: Milestone | null
  parent: IssueLink | null
  subIssues: SubIssue[]
  timeline: TimelineItem[]
}

/** /projects/{owner}/{repo}/issues/{number} */
export default function IssueDetailPage({ repo, number }: { repo: string; number: number }) {
  const issue = useQuery({
    queryKey: ['issue', repo, number],
    queryFn: () => getJson<IssueDetail>(`/api/projects/${repo}/issues/${number}`),
  })

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href="/issues" className="hover:text-foreground">
            Issues
          </a>{' '}
          / <span className="font-mono text-foreground">#{number}</span>
        </span>
      }
      actions={<RefreshButton />}
    >
      {issue.isPending && (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      )}
      {issue.isError && <Notice tone="error">{issue.error.message}</Notice>}
      {issue.data && <Detail repo={repo} i={issue.data} />}
    </AppShell>
  )
}

function Detail({ repo, i }: { repo: string; i: IssueDetail }) {
  const owner = useOwner()
  return (
    // On phones the properties go between the title and the rest.
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr]">
      <header className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
            <a
              href={`/projects/${repo}?tab=issues`}
              className="flex min-w-0 items-center gap-1.5 hover:text-foreground"
            >
              <ProjectChip repo={repo} className="size-5 rounded-[7px] text-[9px]" />
              <span className="truncate">{repoName(repo)}</span>
            </a>
            <CaretRightIcon className="size-3 shrink-0 text-subtle" />
            <span className="font-mono text-xs font-medium text-foreground">#{i.number}</span>
          </p>
          <div className="flex items-center gap-1">
            <CopyButton text={i.url} label="Copy the link to GitHub" icon={LinkIcon} size="default">
              Copy link
            </CopyButton>
            <a
              href={i.url}
              target="_blank"
              rel="noreferrer"
              aria-label="Open on GitHub"
              title="Open on GitHub"
              className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
            >
              <ArrowSquareOutIcon />
            </a>
            <ListPosition href={issueHref(repo, i.number)} />
          </div>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words">{i.title}</h1>
        <div className="mt-3 text-sm text-muted-foreground [&_:is(h1,h2,h3,h4,strong)]:text-foreground">
          {i.bodyHtml ? <Markdown html={i.bodyHtml} /> : 'No description.'}
        </div>
      </header>
      <div className="lg:row-span-2 lg:h-full">
        <IssueProperties repo={repo} issue={i} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {(owner || i.subIssues.length > 0) && <SubIssues repo={repo} number={i.number} list={i.subIssues} />}
        <Activity items={i.timeline}>
          {owner && <CommentForm repo={repo} number={i.number} />}
        </Activity>
        <Footer repo={repo} i={i} />
      </div>
    </div>
  )
}

/** "2 / 37" with previous and next, when the issue was opened from a list. */
function ListPosition({ href }: { href: string }) {
  const position = listPosition(href)
  if (!position) return null
  return (
    <nav aria-label="Issues in this list" className="flex items-center gap-1">
      <span className="mx-1 h-4 w-px bg-border" />
      <span className="px-1 text-xs text-muted-foreground tabular-nums">
        {position.place} / {position.total}
      </span>
      <Neighbor href={position.previous} label="Previous issue" icon={ArrowUpIcon} />
      <Neighbor href={position.next} label="Next issue" icon={ArrowDownIcon} />
    </nav>
  )
}

function Neighbor({ href, label, icon: Icon }: { href: string | undefined; label: string; icon: Icon }) {
  const className = buttonVariants({ variant: 'ghost', size: 'icon-sm' })
  return href ? (
    <a href={href} aria-label={label} title={label} className={className}>
      <Icon />
    </a>
  ) : (
    <span aria-hidden className={cn(className, 'pointer-events-none opacity-40')}>
      <Icon />
    </span>
  )
}

function SubIssues({ repo, number, list }: { repo: string; number: number; list: SubIssue[] }) {
  const [adding, setAdding] = useState(false)
  const owner = useOwner()
  const done = list.filter((s) => s.state === 'CLOSED').length
  return (
    <section aria-label="Sub-issues" className="rounded-2xl border bg-card p-5">
      <header className="flex h-7 items-center justify-between gap-3">
        <h2 className="text-[14px] leading-[22px] font-semibold">
          Sub-issues{' '}
          {list.length > 0 && (
            <span className="ml-1 text-xs font-normal text-muted-foreground tabular-nums">
              {done}/{list.length}
            </span>
          )}
        </h2>
        <div className="flex items-center gap-3">
          {list.length > 0 && (
            <div
              role="progressbar"
              aria-label="Sub-issues done"
              aria-valuenow={done}
              aria-valuemax={list.length}
              className="h-1.5 w-24 overflow-hidden rounded-full bg-input sm:w-32"
            >
              <div className="h-full rounded-full bg-brand" style={{ width: `${(done / list.length) * 100}%` }} />
            </div>
          )}
          {owner && (
            <Button variant="ghost" aria-label="Add a sub-issue" aria-expanded={adding} onClick={() => setAdding(!adding)}>
              <PlusIcon /> Add
            </Button>
          )}
        </div>
      </header>
      <ul className="-mx-2 mt-3 empty:hidden">
        {list.map((s) => (
          <li key={s.url}>
            <a
              href={issueHref(s.repo, s.number)}
              onClick={() => rememberList(list.map((l) => issueHref(l.repo, l.number)))}
              className="flex min-h-9 items-center gap-2.5 rounded-[14px] px-2 py-1 text-sm compact:min-h-7 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <StatusIcon status={s.status} />
              <span className="w-10 shrink-0 font-mono text-xs text-muted-foreground">#{s.number}</span>
              <span
                className={cn('min-w-0 flex-1 break-words', s.status === 'done' && 'text-muted-foreground line-through')}
              >
                {s.title}
              </span>
              <span className="shrink-0 **:data-[slot=avatar]:size-[18px]!">
                <PeopleAvatars people={s.assignees} />
              </span>
            </a>
          </li>
        ))}
      </ul>
      {adding && <AddSubIssue repo={repo} number={number} />}
    </section>
  )
}

/** Stays open, to add several in a row. */
function AddSubIssue({ repo, number }: { repo: string; number: number }) {
  const [title, setTitle] = useState('')
  const { saving, error, save } = useSave(repo, number)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (saving || !title.trim()) return
        save(async () => {
          await send(`/api/projects/${repo}/issues/${number}/sub-issues`, 'POST', { title })
          setTitle('')
        })
      }}
      className="mt-3 flex flex-col gap-2"
    >
      <div className="flex gap-2">
        <Input
          aria-label="Title of the new sub-issue"
          placeholder="Title of the new sub-issue"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="off"
          autoFocus
        />
        <Button type="submit" size="lg" disabled={saving || !title.trim()}>
          {saving ? 'Creating…' : 'Create'}
        </Button>
      </div>
      <SaveError error={error} />
    </form>
  )
}

/** Runs a change to the issue, then loads it again. */
function useSave(repo: string, number: number) {
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
  return { saving, error, save }
}

function SaveError({ error }: { error: string | null }) {
  return (
    error && (
      <div role="alert">
        <Notice tone="error">{error}</Notice>
      </div>
    )
  )
}

const SEND_KEY = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl'

function CommentForm({ repo, number }: { repo: string; number: number }) {
  const me = useMe().data
  const [body, setBody] = useState('')
  const { saving, error, save } = useSave(repo, number)
  const canSend = !saving && body.trim() !== ''

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSend) return
        save(async () => {
          await send(`/api/projects/${repo}/issues/${number}/comments`, 'POST', { body })
          setBody('')
        })
      }}
      className="mt-5 flex items-start gap-3"
    >
      <PersonAvatar login={me?.login ?? null} avatarUrl={me?.avatarUrl} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="rounded-2xl bg-input/50 p-1.5 focus-within:ring-2 focus-within:ring-ring/50">
          <textarea
            aria-label="Add a comment"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            placeholder="Leave a comment… (Markdown works)"
            // 16px on phones, or iOS zooms in on the field.
            className="block field-sizing-content min-h-12 w-full resize-none bg-transparent px-2 py-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          <div className="flex items-center justify-between gap-2 pl-2">
            <span className="text-xs text-subtle">{SEND_KEY} Enter to send</span>
            <Button type="submit" disabled={!canSend}>
              <PaperPlaneRightIcon /> Comment
            </Button>
          </div>
        </div>
        <SaveError error={error} />
      </div>
    </form>
  )
}

function Footer({ repo, i }: { repo: string; i: IssueDetail }) {
  const { saving, error, save } = useSave(repo, i.number)
  const open = i.state === 'OPEN'
  const owner = useOwner()
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <a href="/issues" className={buttonVariants({ variant: 'ghost' })}>
          ← All issues
        </a>
        {owner && (
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() =>
              save(() => send(`/api/projects/${repo}/issues/${i.number}`, 'PATCH', { state: open ? 'closed' : 'open' }))
            }
          >
            {open ? <CheckIcon /> : <ArrowCounterClockwiseIcon />}
            {open ? 'Close issue' : 'Reopen issue'}
          </Button>
        )}
      </div>
      <SaveError error={error} />
    </>
  )
}
