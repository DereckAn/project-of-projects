import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { FilterSelect } from '@/components/filter-select'
import { type Issue, LabelBadge } from '@/components/issue-row'
import { PeopleAvatars } from '@/components/person-avatar'
import { Skeleton } from '@/components/ui/skeleton'
import { issueHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

import { getJson, send } from './api'

// Match board::{Board, Card, Status} in crates/core.
type Status = 'todo' | 'in-progress' | 'done'
type Card = Issue & { repo: string; status: Status; hasBoard: boolean }
type Board = { cards: Card[]; truncated: string[] }

const COLUMNS: [Status, string, string][] = [
  ['todo', 'Todo', 'bg-muted-foreground'],
  ['in-progress', 'In Progress', 'bg-amber-400'],
  ['done', 'Done', 'bg-emerald-400'],
]

const KEY = ['board']

/** /board: issues of the selected projects by status. Dragging a card changes it on GitHub. */
export default function BoardPage() {
  const queryClient = useQueryClient()
  const board = useQuery({ queryKey: KEY, queryFn: () => getJson<Board>('/api/board') })
  const [repo, setRepo] = useState(() => new URLSearchParams(window.location.search).get('project') ?? '')
  const [dragged, setDragged] = useState<Card | null>(null)
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const cards = board.data?.cards ?? []
  const repos = [...new Set(cards.map((c) => c.repo))].sort((a, b) => a.localeCompare(b))
  const shown = cards.filter((c) => !repo || c.repo === repo)

  const setStatus = (url: string, status: Status) =>
    queryClient.setQueryData<Board>(
      KEY,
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
    await queryClient.cancelQueries({ queryKey: KEY })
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

  return (
    <AppShell title="Board" actions={<RefreshButton />}>
      <PageHeader
        title="Board"
        description="Drag a card to change its status on GitHub. Moving it to Done closes the issue, moving it out reopens it."
        action={
          <FilterSelect name="Project" all="All projects" value={repo} onChange={setRepo}>
            {repos.map((r) => (
              <option key={r} value={r}>
                {repoName(r)}
              </option>
            ))}
          </FilterSelect>
        }
      />
      {error && (
        <div role="alert" className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {board.isError && <Notice tone="error">{board.error.message}</Notice>}
      {!board.isError && (
        <div className="-mx-2 flex snap-x gap-3 overflow-x-auto px-2 pb-2">
          {COLUMNS.map(([status, name, dot]) => {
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
                  'w-72 shrink-0 snap-start rounded-2xl bg-panel p-1 ring-1 ring-border lg:w-auto lg:flex-1 lg:basis-0',
                  dragged && dragged.status !== status && 'ring-primary/50',
                )}
              >
                <h2 className="flex items-center gap-2 px-2 py-1.5 text-sm font-medium">
                  <span className={cn('size-2 rounded-full', dot)} />
                  {name}
                  {board.data && <span className="text-muted-foreground tabular-nums">{list.length}</span>}
                </h2>
                {status === 'done' && (
                  <p className="px-2 pb-1.5 text-xs text-muted-foreground">The last 10 closed per project.</p>
                )}
                {board.isPending ? (
                  <Skeleton className="h-24 rounded-lg" />
                ) : (
                  <ul className="flex flex-col gap-2">
                    {list.map((c) => (
                      <CardItem
                        key={c.url}
                        card={c}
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
  saving,
  onDrag,
  onMove,
}: {
  card: Card
  saving: boolean
  onDrag: (card: Card | null) => void
  onMove: (status: Status) => void
}) {
  return (
    <li
      draggable={!saving}
      onDragStart={(e) => {
        // Firefox only drags elements that carry data.
        e.dataTransfer.setData('text/plain', c.url)
        e.dataTransfer.effectAllowed = 'move'
        onDrag(c)
      }}
      onDragEnd={() => onDrag(null)}
      className={cn(
        'flex cursor-grab flex-col gap-2 rounded-xl bg-card p-3 text-sm ring-1 ring-border active:cursor-grabbing',
        saving && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <ProjectChip repo={c.repo} className="h-5 w-8 text-[9px]" />
        <span className="min-w-0 truncate">{repoName(c.repo)}</span>
        <span className="font-mono">#{c.number}</span>
      </div>
      {/* Not draggable itself, so dragging the title moves the card, not the link. */}
      <a href={issueHref(c.repo, c.number)} draggable={false} className="break-words hover:underline">
        {c.title}
      </a>
      {c.labels.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {c.labels.map((l) => (
            <LabelBadge key={l.name} label={l} />
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        {/* The way to move a card by keyboard or touch. */}
        <select
          aria-label={`Status of #${c.number} ${c.title}`}
          value={c.status}
          disabled={saving}
          onChange={(e) => onMove(e.target.value as Status)}
          className="h-7 field-select text-xs text-muted-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {COLUMNS.map(([status, name]) => (
            <option key={status} value={status} disabled={status === 'in-progress' && !c.hasBoard}>
              {name}
            </option>
          ))}
        </select>
        <PeopleAvatars people={c.assignees} />
      </div>
    </li>
  )
}
