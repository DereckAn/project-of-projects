import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader, RefreshButton } from '@/components/app-shell'
import { type Issue, IssueRow } from '@/components/issue-row'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { repoName } from '@/lib/project'

import { getJson } from './api'

// Matches issues::RepoIssue in crates/core.
type RepoIssue = Issue & { repo: string }

// The values of `?filter=` in GET /api/issues.
const TABS = [
  ['all', 'All'],
  ['assigned', 'Assigned to me'],
  ['created', 'Created by me'],
  ['mentions', 'Mentions'],
] as const

const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b))

/** /issues: open issues across the selected projects. */
export default function IssuesPage() {
  const [tab, setTab] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [label, setLabel] = useState('')
  const [repo, setRepo] = useState('')
  const issues = useQuery({
    queryKey: ['issues', tab],
    queryFn: () => getJson<RepoIssue[]>(`/api/issues?filter=${tab}`),
  })

  const all = issues.data ?? []
  const text = search.trim().toLowerCase()
  const shown = all.filter(
    (i) =>
      (!repo || i.repo === repo) &&
      (!label || i.labels.some((l) => l.name === label)) &&
      (!text || `#${i.number} ${i.title}`.toLowerCase().includes(text)),
  )
  // The chosen value stays listed even if the current tab has no issue with it.
  const labels = unique([...all.flatMap((i) => i.labels.map((l) => l.name)), label].filter(Boolean))
  const repos = unique([...all.map((i) => i.repo), repo].filter(Boolean))

  return (
    <AppShell title="Issues" actions={<RefreshButton />}>
      <PageHeader title="Issues" description="Open issues across your selected projects, ideas included." />
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(String(value))}
        className="rounded-xl bg-muted/30 p-2 ring-1 ring-foreground/10"
      >
        <div className="overflow-x-auto">
          <TabsList variant="line" aria-label="Issues" className="mb-1 px-2">
            {TABS.map(([value, name]) => (
              <TabsTrigger key={value} value={value}>
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-2 pb-1">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title or #number…"
              aria-label="Search issues"
              className="pl-8"
            />
          </div>
          <Select name="Project" all="All projects" value={repo} onChange={setRepo}>
            {repos.map((r) => (
              <option key={r} value={r}>
                {repoName(r)}
              </option>
            ))}
          </Select>
          <Select name="Label" all="All labels" value={label} onChange={setLabel}>
            {labels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </Select>
        </div>
        <TabsContent value={tab}>
          {issues.isPending && (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          )}
          {issues.isError && <Notice tone="error">{issues.error.message}</Notice>}
          {issues.data && shown.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {all.length > 0 ? 'No issues match these filters.' : 'No open issues here.'}
            </p>
          )}
          {shown.length > 0 && (
            <>
              <ul className="divide-y overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
                {shown.map((i) => (
                  <IssueRow key={i.url} issue={i} repo={i.repo} />
                ))}
              </ul>
              <p className="px-2 pt-3 pb-1 text-xs text-muted-foreground" aria-live="polite">
                {shown.length === all.length ? all.length : `${shown.length} of ${all.length}`} open{' '}
                {all.length === 1 ? 'issue' : 'issues'}
              </p>
            </>
          )}
        </TabsContent>
      </Tabs>
    </AppShell>
  )
}

/** A native select whose first option clears the filter. */
function Select({
  name,
  all,
  value,
  onChange,
  children,
}: {
  name: string
  all: string
  value: string
  onChange: (value: string) => void
  children: React.ReactNode
}) {
  return (
    <select
      aria-label={name}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 max-w-48 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <option value="">{all}</option>
      {children}
    </select>
  )
}
