import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderGit2, Lightbulb, RefreshCw } from 'lucide-react'
import { useEffect } from 'react'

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
import { getJson } from '@/api'
import { projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

type Project = { repo: string }

const PAGES = [
  { href: '/', label: 'Projects', icon: FolderGit2 },
  { href: '/ideas', label: 'Ideas', icon: Lightbulb },
]

/** ⌘K / Ctrl+K palette: jump to pages and projects, add an idea, refresh. */
export function CommandPalette({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const queryClient = useQueryClient()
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
    if (kind === 'refresh') {
      // One ?refresh call clears the server's whole cache; then everything refetches fresh.
      await fetch('/api/repos?refresh=1')
      await queryClient.invalidateQueries()
    }
  }

  const selected = projects.data ?? []

  return (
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
              <RefreshCw /> Refresh from GitHub
            </CommandItem>
            {selected.map(({ repo }) => (
              <CommandItem key={repo} value={`idea:${repo}`}>
                <Lightbulb /> New idea in {repoName(repo)}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
