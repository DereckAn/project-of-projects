import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowsClockwiseIcon,
  CalendarBlankIcon,
  ChartPieSliceIcon,
  FolderIcon,
  KanbanIcon,
  LightbulbIcon,
  PlusCircleIcon,
  ListChecksIcon,
  RowsIcon,
  TrayIcon,
} from '@phosphor-icons/react'
import { useEffect, useState } from 'react'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { NewIssueDialog } from '@/components/new-issue'
import { getJson, refreshAll } from '@/api'
import { projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

type Project = { repo: string }

const PAGES = [
  { href: '/', label: 'Dashboard', icon: ChartPieSliceIcon },
  { href: '/inbox', label: 'Inbox', icon: TrayIcon },
  { href: '/projects', label: 'Projects', icon: FolderIcon },
  { href: '/issues', label: 'Issues', icon: ListChecksIcon },
  { href: '/board', label: 'Board', icon: KanbanIcon },
  { href: '/calendar', label: 'Calendar', icon: CalendarBlankIcon },
  { href: '/timeline', label: 'Timeline', icon: RowsIcon },
  { href: '/ideas', label: 'Ideas', icon: LightbulbIcon },
]

/** ⌘K / Ctrl+K palette: jump to pages and projects, add an issue or idea, refresh. */
export function CommandPalette({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const [issueRepo, setIssueRepo] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => getJson<Project[]>('/api/projects'),
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  async function run(value: string) {
    setOpen(false)
    const [kind, arg] = value.split(':', 2) as [string, string]
    if (kind === 'go') window.location.href = arg
    if (kind === 'idea') window.location.href = `/projects/${arg}?tab=ideas`
    if (kind === 'issue') {
      setIssueRepo(arg)
      setCreating(true)
    }
    if (kind === 'refresh') {
      await refreshAll(queryClient)
    }
  }

  const selected = projects.data ?? []

  return (
    <>
      <CommandDialog open={open} onOpenChange={setOpen} title="Command palette">
        <Command onAction={(value) => run(String(value))}>
          <CommandInput placeholder="Search pages, projects and actions…" />
          <CommandEmpty>No results.</CommandEmpty>
          <CommandList>
            <CommandGroup heading="Pages">
              {PAGES.map(({ href, label, icon: Icon }) => (
                <CommandItem key={href} value={`go:${href}`}>
                  <Icon /> {label}
                </CommandItem>
              ))}
            </CommandGroup>
            {selected.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Projects">
                  {selected.map(({ repo }) => (
                    <CommandItem key={repo} value={`go:/projects/${repo}`}>
                      <span className={cn('size-2 rounded-full', projectColor(repo).dot)} />
                      {repoName(repo)}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
            <CommandSeparator />
            <CommandGroup heading="Actions">
              <CommandItem value="refresh:">
                <ArrowsClockwiseIcon /> Refresh from GitHub
              </CommandItem>
              {selected.map(({ repo }) => (
                <CommandItem key={repo} value={`issue:${repo}`}>
                  <PlusCircleIcon /> New issue in {repoName(repo)}
                </CommandItem>
              ))}
              {selected.map(({ repo }) => (
                <CommandItem key={repo} value={`idea:${repo}`}>
                  <LightbulbIcon /> New idea in {repoName(repo)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
      {issueRepo && (
        <NewIssueDialog key={issueRepo} repo={issueRepo} open={creating} setOpen={setCreating} />
      )}
    </>
  )
}
