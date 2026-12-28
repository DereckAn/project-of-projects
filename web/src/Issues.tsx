import { CaretDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { FilterSelect } from '@/components/filter-select'
import { LabelBadge } from '@/components/issue-row'
import { PeopleAvatars } from '@/components/person-avatar'
import { type Status, StatusIcon } from '@/components/status-icon'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { type Card, useBoard } from '@/lib/board'
import { dayKey, dueKey, formatDay, keyToDate } from '@/lib/calendar'
import { issueHref, rememberList } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { useMe, useNow, useOwner } from './api'

const GROUPS: Status[] = ['in-progress', 'todo', 'done']

/** Labels a row shows; the rest are counted. */
const MAX_LABELS = 3

const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b))

/** /issues: the selected projects' issues by status. */
export default function IssuesPage() {
  const [search, setSearch] = useState('')
  const [label, setLabel] = useState('')
  const [repo, setRepo] = useState('')
  const board = useBoard()
  const me = useMe().data?.login

  const all = board.data?.cards ?? []
  const text = search.trim().toLowerCase()
  const matching = all.filter(
    (i) =>
      (!repo || i.repo === repo) &&
      (!label || i.labels.some((l) => l.name === label)) &&
      (!text || `#${i.number} ${i.title}`.toLowerCase().includes(text)),
  )
  const allTabs: [string, string, Card[]][] = [
    ['all', 'All issues', matching],
    ['assigned', 'Assigned to me', matching.filter((i) => i.assignees.some((a) => a.login === me))],
    ['created', 'Created by me', matching.filter((i) => i.author === me)],
  ]
  // The other two are about whoever is signed in.
  const tabs = useOwner() ? allTabs : allTabs.slice(0, 1)
  // The chosen value stays listed even if no issue has it anymore.
  const labels = unique([...all.flatMap((i) => i.labels.map((l) => l.name)), label].filter(Boolean))
  const repos = unique([...all.map((i) => i.repo), repo].filter(Boolean))

  return (
    <AppShell title="Issues" actions={<RefreshButton />}>
      <PageHeader title="Issues" description="Track work across the selected projects, ideas included." />
      <Tabs defaultValue="all" className="gap-0 rounded-2xl border bg-panel p-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 pt-1">
          <div className="max-w-full overflow-x-auto py-1.5 [scrollbar-width:none]">
            <TabsList variant="line" aria-label="Issues">
              {tabs.map(([value, name, list]) => (
                <TabsTrigger key={value} value={value}>
                  {name}
                  {board.data && (
                    <span className="text-xs font-normal text-subtle tabular-nums">{list.length}</span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 py-2 max-sm:w-full">
            <div className="relative w-52 max-sm:w-full">
              <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search issues…"
                aria-label="Search issues by title or number"
                className="bg-card pl-8"
              />
            </div>
            <FilterSelect name="Project" all="All projects" value={repo} onChange={setRepo}>
              {repos.map((r) => (
                <option key={r} value={r}>
                  {repoName(r)}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect name="Label" all="All labels" value={label} onChange={setLabel}>
              {labels.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </FilterSelect>
          </div>
        </div>
        {tabs.map(([value, , list]) => (
          <TabsContent key={value} value={value}>
            {board.isPending && <Skeleton className="h-96 rounded-[14px]" />}
            {board.isError && (
              <div className="px-3 py-2">
                <Notice tone="error">{board.error.message}</Notice>
              </div>
            )}
            {board.data && list.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted-foreground">
                {search || repo || label ? 'No issues match these filters.' : 'No issues here.'}
              </p>
            )}
            {list.length > 0 && <Groups list={list} />}
          </TabsContent>
        ))}
      </Tabs>
      {board.data && board.data.truncated.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Only the 100 last updated open issues of {board.data.truncated.map(repoName).join(', ')} are shown.
        </p>
      )}
    </AppShell>
  )
}

function Groups({ list }: { list: Card[] }) {
  const today = dayKey(new Date(useNow(60_000)))
  const groups = GROUPS.map((status) => [status, list.filter((i) => i.status === status)] as const).filter(
    ([, issues]) => issues.length > 0,
  )
  const remember = () => rememberList(groups.flatMap(([, issues]) => issues.map((i) => issueHref(i.repo, i.number))))
  return (
    <div className="divide-y overflow-hidden rounded-[14px] border bg-card">
      {groups.map(([status, issues]) => (
        // Done starts closed, as it's not what's left to do, unless there's nothing else.
        <details key={status} open={status !== 'done' || groups.length === 1} className="group">
          <summary className="flex h-9 cursor-pointer list-none items-center gap-2 bg-panel/70 px-4 text-sm font-medium outline-none select-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
            <CaretDownIcon className="size-3 text-muted-foreground group-not-open:-rotate-90" aria-hidden />
            <StatusIcon status={status} label />
            <span className="text-xs font-normal text-subtle tabular-nums">{issues.length}</span>
            {status === 'done' && (
              <span className="truncate text-xs font-normal text-subtle">· last 10 closed per project</span>
            )}
          </summary>
          <ul>
            {issues.map((i) => (
              <IssueRow key={i.url} issue={i} today={today} onOpen={remember} />
            ))}
          </ul>
        </details>
      ))}
    </div>
  )
}

function IssueRow({ issue: i, today, onOpen }: { issue: Card; today: string; onOpen: () => void }) {
  const late = i.dueOn && i.status !== 'done' && dueKey(i.dueOn) < today
  return (
    // The title's link covers the row; the project's is above it.
    <li className="relative flex min-h-10 items-center gap-2.5 border-t px-4 py-1.5 compact:min-h-8 compact:py-0.5 text-sm hover:bg-muted/50">
      <StatusIcon status={i.status} />
      <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground max-sm:hidden">#{i.number}</span>
      <a
        href={issueHref(i.repo, i.number)}
        onClick={onOpen}
        title={i.title}
        className="min-w-0 flex-1 truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        {i.title}
      </a>
      <span className="flex shrink-0 items-center gap-1 max-md:hidden">
        {i.labels.slice(0, MAX_LABELS).map((l) => (
          <LabelBadge key={l.name} label={l} />
        ))}
        {i.labels.length > MAX_LABELS && (
          <span className="text-xs text-muted-foreground">+{i.labels.length - MAX_LABELS}</span>
        )}
      </span>
      <a href={`/projects/${i.repo}`} title={repoName(i.repo)} className="relative shrink-0">
        <ProjectChip repo={i.repo} className="size-5 rounded-[7px] text-[9px]" />
      </a>
      <span className={cn('w-12 shrink-0 text-right text-xs text-muted-foreground max-sm:hidden', late && 'text-red-400')}>
        {i.dueOn && (
          <time dateTime={dueKey(i.dueOn)} title={late ? 'Its milestone was due' : 'Its milestone is due'}>
            {formatDay(keyToDate(dueKey(i.dueOn)), { month: 'short', day: 'numeric' })}
          </time>
        )}
      </span>
      <span className="flex min-w-5 shrink-0 justify-end **:data-[slot=avatar]:size-5!">
        <PeopleAvatars people={i.assignees} />
      </span>
    </li>
  )
}
