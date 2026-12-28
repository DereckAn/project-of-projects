import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowSquareOutIcon,
  BellIcon,
  ChatsCircleIcon,
  ChecksIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  PlayCircleIcon,
  CircleIcon,
  TagIcon,
  TrayIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, ProjectChip, RefreshButton } from '@/components/app-shell'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatDateTime } from '@/lib/calendar'
import { linkTo, localHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn, groupByDay, timeAgo } from '@/lib/utils'

import { type Notification, send, useNotifications, useNow } from './api'

const KINDS: Record<string, [string, React.ComponentType<{ className?: string }>]> = {
  Issue: ['issue', CircleIcon],
  PullRequest: ['pull request', GitPullRequestIcon],
  Release: ['releases', TagIcon],
  CheckSuite: ['CI runs', PlayCircleIcon],
  Commit: ['commit', GitCommitIcon],
  Discussion: ['discussions', ChatsCircleIcon],
}
const kindOf = (kind: string) => KINDS[kind] ?? ['repository', BellIcon]

const REASONS: Record<string, string> = {
  assign: 'You were assigned',
  author: 'You opened this',
  ci_activity: 'CI activity',
  comment: 'You commented on this',
  manual: 'You subscribed to this',
  mention: 'You were mentioned',
  review_requested: 'Your review was requested',
  state_change: 'You changed its state',
  subscribed: 'You watch this repo',
  team_mention: 'Your team was mentioned',
}
const reasonOf = (reason: string) => REASONS[reason] ?? reason.replaceAll('_', ' ')

const isMention = (n: Notification) => n.reason === 'mention' || n.reason === 'team_mention'

/** /inbox: GitHub notifications of the selected projects. */
export default function InboxPage() {
  const queryClient = useQueryClient()
  const notifications = useNotifications()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const all = notifications.data ?? []
  const unread = all.filter((n) => n.unread)
  // Looked up in every notification, so it stays open after leaving the Unread tab.
  const selected = all.find((n) => n.id === selectedId)

  /** Marks one notification, or all of them, as read on GitHub and then here. */
  async function markRead(id?: string) {
    setSaving(true)
    setError(null)
    try {
      await send(id ? `/api/notifications/${id}/read` : '/api/notifications/read', 'POST')
      // Updated here instead of refetched: GitHub can take a moment to catch up.
      await queryClient.cancelQueries({ queryKey: ['notifications'] })
      queryClient.setQueryData<Notification[]>(['notifications'], (old) =>
        old?.map((n) => (!id || n.id === id ? { ...n, unread: false } : n)),
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const tabs: [string, string, Notification[], string][] = [
    ['all', 'All', all, 'No notifications in your selected projects.'],
    ['unread', 'Unread', unread, "You're all caught up."],
    ['mentions', 'Mentions', all.filter(isMention), 'No mentions.'],
  ]

  return (
    <AppShell title="Inbox" actions={<RefreshButton />}>
      <PageHeader
        title="Inbox"
        description="GitHub notifications for your selected projects."
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={saving || unread.length === 0}
            onClick={() => markRead()}
          >
            <ChecksIcon /> Mark all as read
          </Button>
        }
      />
      {error && (
        <div role="alert" className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {notifications.isError && <Notice tone="error">{notifications.error.message}</Notice>}
      {notifications.isPending && (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      )}
      {notifications.data && (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Tabs defaultValue="unread" className="rounded-2xl bg-panel p-1 ring-1 ring-border">
            <TabsList variant="line" aria-label="Notifications" className="mb-1 px-2">
              {tabs.map(([value, label, items]) => (
                <TabsTrigger key={value} value={value}>
                  {label}
                  <span className="text-muted-foreground tabular-nums">{items.length}</span>
                </TabsTrigger>
              ))}
            </TabsList>
            {tabs.map(([value, , items, empty]) => (
              <TabsContent key={value} value={value}>
                {items.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-muted-foreground">{empty}</p>
                ) : (
                  <Days items={items} selectedId={selectedId} onSelect={setSelectedId} />
                )}
              </TabsContent>
            ))}
          </Tabs>
          {/* Pinned above the list on narrow screens, so it stays visible while scrolling. */}
          <aside
            aria-label="Notification details"
            className="sticky top-15 z-10 order-first rounded-2xl bg-card p-5 ring-1 ring-border lg:top-18 lg:order-none"
          >
            {selected ? (
              <Detail n={selected} saving={saving} onRead={() => markRead(selected.id)} />
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <TrayIcon className="size-4" /> Select a notification to see its details.
              </p>
            )}
          </aside>
        </div>
      )}
    </AppShell>
  )
}

/** Notifications under a heading per local day; `items` come newest first. */
function Days({
  items,
  selectedId,
  onSelect,
}: {
  items: Notification[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const now = useNow(60_000)
  return (
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-border">
      {groupByDay(items, (n) => n.updatedAt).map(([day, list]) => (
        <section key={day}>
          <h2 className="border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">{day}</h2>
          <ul className="divide-y border-b">
            {list.map((n) => {
              const [, Icon] = kindOf(n.kind)
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    aria-pressed={n.id === selectedId}
                    onClick={() => onSelect(n.id)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm compact:py-1 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-muted/60"
                  >
                    <span className={cn('size-2 shrink-0 rounded-full', n.unread && 'bg-brand')}>
                      {n.unread && <span className="sr-only">Unread</span>}
                    </span>
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate', n.unread ? 'font-medium' : 'text-muted-foreground')}>
                        {n.title}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {repoName(n.repo)} · {reasonOf(n.reason)}
                      </span>
                    </span>
                    <time dateTime={n.updatedAt} className="shrink-0 text-xs text-muted-foreground">
                      {timeAgo(new Date(n.updatedAt).getTime(), now)}
                    </time>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Detail({ n, saving, onRead }: { n: Notification; saving: boolean; onRead: () => void }) {
  const [label] = kindOf(n.kind)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <ProjectChip repo={n.repo} />
        <a href={`/projects/${n.repo}`} className="min-w-0 truncate text-sm font-medium hover:underline">
          {repoName(n.repo)}
        </a>
      </div>
      <h2 className="text-sm font-semibold break-words">{n.title}</h2>
      <p className="text-sm text-muted-foreground">
        {reasonOf(n.reason)} · {formatDateTime(n.updatedAt)}
      </p>
      <div className="flex flex-wrap gap-2">
        <a {...linkTo(n.url)} className={buttonVariants({ size: 'sm' })}>
          {localHref(n.url) ? (
            `Open ${label}`
          ) : (
            <>
              <ArrowSquareOutIcon /> Open {label} on GitHub
            </>
          )}
        </a>
        <Button variant="outline" size="sm" disabled={saving || !n.unread} onClick={onRead}>
          <ChecksIcon /> {n.unread ? 'Mark as read' : 'Read'}
        </Button>
      </div>
    </div>
  )
}
