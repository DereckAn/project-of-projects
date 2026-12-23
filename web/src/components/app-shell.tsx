import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ChartNoAxesGantt, CircleDot, FolderGit2, History, Inbox, LayoutDashboard, Lightbulb, RefreshCw, Search, SquareKanban, Star } from 'lucide-react'
import { useState } from 'react'

import { CommandPalette } from '@/components/command-palette'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { getJson, refreshAll, useNotifications, useNow, useSyncedAt } from '@/api'
import { projectCode, projectColor, repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

type Viewer = { login: string; name: string | null; avatarUrl: string }
type Project = { repo: string; added: string; pinned: boolean }
type Idea = { repo: string }

/** Sidebar + inset content panel shared by every page. */
export function AppShell({
  title,
  actions,
  children,
}: {
  /** Shown in the top bar, e.g. "Projects" or "Projects / bevy_game". */
  title: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  const [paletteOpen, setPaletteOpen] = useState(false)

  return (
    <SidebarProvider>
      <AppSidebar onSearch={() => setPaletteOpen(true)} />
      <CommandPalette open={paletteOpen} setOpen={setPaletteOpen} />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="mr-1 h-4" />
          <div className="min-w-0 truncate text-sm font-medium">{title}</div>
          <div className="ml-auto flex items-center gap-3">
            <SyncedIndicator />
            {actions}
          </div>
        </header>
        <div className="flex-1 px-6 py-8 md:px-10">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}

/** "Synced 2 min ago": age of the oldest GitHub data on the page. */
function SyncedIndicator() {
  const synced = useSyncedAt()
  const now = useNow(15_000)
  if (synced === null) return null
  return (
    <span
      className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex"
      title={new Date(synced).toLocaleString()}
    >
      <History className="size-3.5" />
      Synced {timeAgo(synced, now)}
    </span>
  )
}

/** Clears the server's GitHub cache, then refetches everything on the page. */
export function RefreshButton() {
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  async function refresh() {
    setRefreshing(true)
    try {
      await refreshAll(queryClient)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
      <RefreshCw className={cn(refreshing && 'animate-spin')} />
      {refreshing ? 'Refreshing' : 'Refresh'}
    </Button>
  )
}

function AppSidebar({ onSearch }: { onSearch: () => void }) {
  const path = window.location.pathname
  const me = useQuery({ queryKey: ['me'], queryFn: () => getJson<Viewer>('/api/me') })
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => getJson<Project[]>('/api/projects'),
  })
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => getJson<Idea[]>('/api/ideas') })
  const notifications = useNotifications()

  const nav = [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard, active: path === '/', badge: undefined },
    {
      href: '/inbox',
      label: 'Inbox',
      icon: Inbox,
      active: path === '/inbox',
      badge: notifications.data?.filter((n) => n.unread).length || undefined,
    },
    {
      href: '/projects',
      label: 'Projects',
      icon: FolderGit2,
      active: /^\/projects\/?$/.test(path),
      badge: undefined,
    },
    {
      href: '/issues',
      label: 'Issues',
      icon: CircleDot,
      active: path === '/issues',
      badge: undefined,
    },
    {
      href: '/board',
      label: 'Board',
      icon: SquareKanban,
      active: path === '/board',
      badge: undefined,
    },
    {
      href: '/calendar',
      label: 'Calendar',
      icon: CalendarDays,
      active: path === '/calendar',
      badge: undefined,
    },
    {
      href: '/timeline',
      label: 'Timeline',
      icon: ChartNoAxesGantt,
      active: path === '/timeline',
      badge: undefined,
    },
    {
      href: '/ideas',
      label: 'Ideas',
      icon: Lightbulb,
      active: path.startsWith('/ideas'),
      badge: ideas.data?.length || undefined,
    },
  ]

  return (
    <Sidebar variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<a href="/" />}>
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
                P
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">project-of-projects</span>
                <span className="truncate text-xs text-muted-foreground">
                  {me.data ? `@${me.data.login}` : 'GitHub dashboard'}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup className="pb-0">
          <button
            type="button"
            onClick={onSearch}
            className="flex h-8 items-center gap-2 rounded-md border bg-background/50 px-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <Search className="size-4" />
            <span className="flex-1 text-left">Search…</span>
            <kbd className="rounded border px-1 font-mono text-[10px]">⌘K</kbd>
          </button>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {nav.map(({ href, label, icon: Icon, active, badge }) => (
                <SidebarMenuItem key={href}>
                  <SidebarMenuButton isActive={active} render={<a href={href} />}>
                    <Icon />
                    <span>{label}</span>
                  </SidebarMenuButton>
                  {badge !== undefined && (
                    <SidebarMenuBadge className="rounded-full bg-primary text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">
                      {badge}
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Your projects</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {projects.data?.length === 0 && (
                <p className="px-2 py-1 text-xs text-muted-foreground">
                  Select repos on the Projects page.
                </p>
              )}
              {projects.data?.map(({ repo, pinned }) => {
                const href = `/projects/${repo}`
                return (
                  <SidebarMenuItem key={repo}>
                    <SidebarMenuButton isActive={path.startsWith(href)} render={<a href={href} />}>
                      <span className={cn('size-2 shrink-0 rounded-full', projectColor(repo).dot)} />
                      <span className="flex-1 truncate">{repoName(repo)}</span>
                      {pinned && <Star className="size-3! fill-amber-400 text-amber-400" aria-label="Pinned" />}
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {projectCode(repo)}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        {me.data && (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                render={<a href={`https://github.com/${me.data.login}`} target="_blank" rel="noreferrer" />}
              >
                <Avatar className="size-8">
                  <AvatarImage src={me.data.avatarUrl} alt="" />
                  <AvatarFallback>{me.data.login.slice(0, 2).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-medium">{me.data.name ?? me.data.login}</span>
                  <span className="truncate text-xs text-muted-foreground">@{me.data.login}</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarFooter>
    </Sidebar>
  )
}

/** Title, description and the page's main action, as at the top of every page. */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}

/** A small stat tile: label with icon, a big number and a hint. */
export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="flex size-7 items-center justify-center rounded-md bg-muted">
          <Icon className="size-4" />
        </span>
        {label}
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
    </div>
  )
}

/** Code chip like `ATL`, colored per repo. */
export function ProjectChip({ repo, className }: { repo: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold',
        projectColor(repo).chip,
        className,
      )}
    >
      {projectCode(repo)}
    </span>
  )
}

/** A short message for loading, empty and error states. */
export function Notice({ tone = 'muted', children }: { tone?: 'muted' | 'error'; children: React.ReactNode }) {
  return (
    <p
      className={cn(
        'text-sm whitespace-pre-wrap',
        tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {children}
    </p>
  )
}
