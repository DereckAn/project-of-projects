import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarBlankIcon, ChatCircleIcon, ListChecksIcon, PlusIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, RefreshButton } from '@/components/app-shell'
import { FilterSelect } from '@/components/filter-select'
import { LabelBadge } from '@/components/issue-row'
import { NewIssueDialog } from '@/components/new-issue'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { type Status, StatusIcon } from '@/components/status-icon'
import { Button } from '@/components/ui/button'
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu'
import { Skeleton } from '@/components/ui/skeleton'
import { type Board, BOARD_KEY, type Card, useBoard } from '@/lib/board'
import { dayKey, dueKey, formatDateTime, formatDay, keyToDate } from '@/lib/calendar'
import { issueHref } from '@/lib/issue'
import { projectCode, projectColor, repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

import { getJson, send, useNow, useOwner } from './api'

const COLUMNS: [Status, string][] = [
  ['todo', 'Todo'],
  ['in-progress', 'In progress'],
  ['done', 'Done'],
]

/** /board: issues of the selected projects by status. Dragging a card changes it on GitHub. */
export default function BoardPage() {
  const queryClient = useQueryClient()
  const board = useBoard()
  const [repo, setRepo] = useState(() => new URLSearchParams(window.location.search).get('project') ?? '')
  const [dragged, setDragged] = useState<Card | null>(null)
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const [person, setPerson] = useState<string | null>(null)
  /** The column a new issue goes in, while its form is open. */
  const [creating, setCreating] = useState<Status | null>(null)
  const now = useNow(60_000)
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => getJson<{ repo: string }[]>('/api/projects') })

  const cards = board.data?.cards ?? []
  const repos = projects.data?.map((p) => p.repo) ?? []
  const inRepo = cards.filter((c) => !repo || c.repo === repo)
  const people = [...new Map(cards.flatMap((c) => c.assignees).map((a) => [a.login, a])).values()]
  const shown = inRepo.filter((c) => !person || c.assignees.some((a) => a.login === person))

  const owner = useOwner()
  const setStatus = (url: string, status: Status) =>
    queryClient.setQueryData<Board>(
      BOARD_KEY,
      (old) => old && { ...old, cards: old.cards.map((c) => (c.url === url ? { ...c, status } : c)) },
    )

  /** Moves the card right away, and back if GitHub refuses. */
  async function move(card: Card, status: Status) {
    if (card.status === status || saving.has(card.url)) return
    setError(null)
    if (status === 'in-progress' && !card.hasBoard) {
      setError(`${card.repo} has no GitHub Project board, so its issues can't be In Progress.`)
      return
    }
    setSaving((s) => new Set(s).add(card.url))
    // So a refetch that started before the move can't undo it.
    await queryClient.cancelQueries({ queryKey: BOARD_KEY })
    setStatus(card.url, status)
    try {
      await send(`/api/projects/${card.repo}/issues/${card.number}/status`, 'PUT', { status })
    } catch (e) {
      setStatus(card.url, card.status)
      setError(`Couldn't move ${repoName(card.repo)} #${card.number}: ${(e as Error).message}`)
    } finally {
      setSaving((s) => new Set([...s].filter((url) => url !== card.url)))
    }
  }

  function closeForm() {
    setCreating(null)
    queryClient.invalidateQueries({ queryKey: BOARD_KEY })
  }

  return (
    <AppShell title="Board" actions={<RefreshButton />}>
      <PageHeader
        title="Board"
        description={
          owner
            ? 'Drag a card to change its status on GitHub. Done closes the issue.'
            : 'What is planned, being worked on and done.'
        }
        action={
          owner && repos.length > 0 && (
            <Button onClick={() => setCreating('todo')}>
              <PlusIcon /> New issue
            </Button>
          )
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterSelect name="Project" all="All projects" value={repo} onChange={setRepo}>
          {repos.map((r) => (
            <option key={r} value={r}>
              {repoName(r)}
            </option>
          ))}
        </FilterSelect>
        {people.length > 0 && (
          <div role="group" aria-label="Assignee" className="flex -space-x-2 pl-1">
            {people.map((p) => (
              <button
                key={p.login}
                type="button"
                aria-pressed={p.login === person}
                aria-label={`Assigned to ${p.login}`}
                title={p.login === person ? 'Show everyone' : `Only ${p.login}`}
                onClick={() => setPerson(p.login === person ? null : p.login)}
                className={cn(
                  'rounded-full outline-none hover:z-10 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:z-10 aria-pressed:ring-2 aria-pressed:ring-brand',
                  person && p.login !== person && 'opacity-50',
                )}
              >
                <PersonAvatar login={p.login} avatarUrl={p.avatarUrl} className="size-7!" />
              </button>
            ))}
          </div>
        )}
      </div>
      {creating && (
        <NewIssueDialog
          key={creating}
          repo={repo || repos[0]}
          repos={repo ? [repo] : repos}
          status={creating}
          open
          setOpen={(open) => !open && closeForm()}
          onCreated={closeForm}
        />
      )}
      {error && (
        <div role="alert" className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {board.isError && <Notice tone="error">{board.error.message}</Notice>}
      {!board.isError && (
        // Fits the window, with each column scrolling: 15.375rem is what's above and below.
        <div className="-mx-2 flex h-[calc(100svh-15.375rem)] min-h-96 snap-x scroll-px-2 gap-3 overflow-x-auto px-2 py-px">
          {COLUMNS.map(([status, name]) => {
            const list = shown.filter((c) => c.status === status)
            return (
              <section
                key={status}
                aria-label={name}
                onDragOver={(e) => {
                  if (dragged) e.preventDefault()
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragged) move(dragged, status)
                  setDragged(null)
                }}
                className={cn(
                  'flex w-72 shrink-0 snap-start flex-col rounded-2xl bg-panel p-1 ring-1 ring-border lg:w-auto lg:min-w-0 lg:flex-1 lg:basis-0',
                  dragged && dragged.status !== status && 'ring-primary/50',
                )}
              >
                <header className="flex h-9 shrink-0 items-center gap-2 pr-1 pl-2.5">
                  <StatusIcon status={status} />
                  <h2 className="text-sm font-medium">{name}</h2>
                  {board.data && <span className="text-xs text-muted-foreground tabular-nums">{list.length}</span>}
                  {status === 'done' && (
                    <span className="truncate text-xs text-subtle">last 10 closed per project</span>
                  )}
                  {owner && repos.length > 0 && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`New issue in ${name}`}
                      title={`New issue in ${name}`}
                      className="ml-auto"
                      onClick={() => setCreating(status)}
                    >
                      <PlusIcon />
                    </Button>
                  )}
                </header>
                {board.isPending ? (
                  <Skeleton className="h-24 rounded-lg" />
                ) : (
                  <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-y-contain [scrollbar-width:none]">
                    {list.map((c) => (
                      <CardItem
                        key={c.url}
                        card={c}
                        now={now}
                        saving={saving.has(c.url)}
                        onDrag={setDragged}
                        onMove={(to) => move(c, to)}
                      />
                    ))}
                    {list.length === 0 && <li className="px-2 py-3 text-sm text-muted-foreground">No issues.</li>}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}
      {board.data && board.data.truncated.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Only the 100 last updated open issues are shown for {board.data.truncated.map(repoName).join(', ')}.
        </p>
      )}
    </AppShell>
  )
}

function CardItem({
  card: c,
  now,
  saving,
  onDrag,
  onMove,
}: {
  card: Card
  now: number
  saving: boolean
  onDrag: (card: Card | null) => void
  onMove: (status: Status) => void
}) {
  const owner = useOwner()
  const late = c.dueOn && c.status !== 'done' && dueKey(c.dueOn) < dayKey(new Date(now))
  return (
    <li
      draggable={owner && !saving}
      onDragStart={(e) => {
        // Firefox only drags elements that carry data.
        e.dataTransfer.setData('text/plain', c.url)
        e.dataTransfer.effectAllowed = 'move'
        onDrag(c)
      }}
      onDragEnd={() => onDrag(null)}
      className={cn(
        'rounded-[14px] border bg-card p-3 text-xs compact:py-1.5 text-muted-foreground',
        owner && 'cursor-grab active:cursor-grabbing',
        saving && 'opacity-60',
      )}
    >
      <div className="mb-1 flex h-4 items-center gap-2">
        <span className="font-mono">#{c.number}</span>
        <time dateTime={c.createdAt} title={`Opened ${formatDateTime(c.createdAt)}`} className="ml-auto text-subtle">
          {timeAgo(new Date(c.createdAt).getTime(), now)}
        </time>
        {owner ? (
          // The way to move a card by keyboard or touch.
          <Menu>
            <MenuTrigger
              disabled={saving}
              aria-label={`Change the status of #${c.number}`}
              title="Change status"
              className="-m-1 rounded-full p-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <StatusIcon status={c.status} />
            </MenuTrigger>
            <MenuContent align="end" aria-label="Status">
              <MenuRadioGroup value={c.status} onValueChange={(s) => onMove(s as Status)}>
                {COLUMNS.map(([status]) => (
                  <MenuRadioItem key={status} value={status} disabled={status === 'in-progress' && !c.hasBoard}>
                    <StatusIcon status={status} label />
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        ) : (
          <StatusIcon status={c.status} />
        )}
      </div>
      {/* Not draggable itself, so dragging the title moves the card, not the link. */}
      <a
        href={issueHref(c.repo, c.number)}
        draggable={false}
        className="text-sm font-medium break-words text-foreground hover:underline"
      >
        {c.title}
      </a>
      {c.summary && <p className="mt-0.5 truncate">{c.summary}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 compact:mt-1">
        <a
          href={`/projects/${c.repo}`}
          draggable={false}
          title={repoName(c.repo)}
          className={cn('rounded-lg px-1.5 leading-5', projectColor(c.repo).chip, 'text-foreground')}
        >
          {projectCode(c.repo)}
        </a>
        {c.labels.map((l) => (
          <LabelBadge key={l.name} label={l} />
        ))}
      </div>
      <div className="mt-2.5 flex min-h-7.5 items-center gap-3 border-t pt-2 compact:mt-1.5 compact:min-h-6 compact:pt-1">
        {c.dueOn && (
          <span className={cn('flex items-center gap-1', late && 'text-red-400')} title={late ? 'Was due' : 'Due'}>
            <CalendarBlankIcon className="size-3.5" aria-label={late ? 'Was due' : 'Due'} />
            {formatDay(keyToDate(dueKey(c.dueOn)), { month: 'short', day: 'numeric' })}
          </span>
        )}
        {c.subIssues.total > 0 && (
          <span className="flex items-center gap-1 tabular-nums" title="Sub-issues done">
            <ListChecksIcon className="size-3.5" aria-label="Sub-issues done" />
            {c.subIssues.completed}/{c.subIssues.total}
          </span>
        )}
        {c.comments > 0 && (
          <span className="flex items-center gap-1 tabular-nums" title="Comments">
            <ChatCircleIcon className="size-3.5" aria-label="Comments" />
            {c.comments}
          </span>
        )}
        <span className="ml-auto **:data-[slot=avatar]:size-5!">
          <PeopleAvatars people={c.assignees} />
        </span>
      </div>
    </li>
  )
}
