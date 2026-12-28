import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { useNow } from '@/api'
import { ProjectChip } from '@/components/app-shell'
import { CardLink, DashboardCard } from '@/components/dashboard-card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/calendar'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

/** How many items a list shows; its page has the rest. */
const SHOWN = 5

type Item = {
  key: string
  icon: React.ReactNode
  title: string
  about: string
  at: string
  link: React.ComponentProps<'a'>
}

/** The first few items of another page, each opening its own. `items` is undefined while loading. */
export function ListCard({
  title,
  count,
  link,
  empty,
  items,
  className,
}: {
  title: string
  count: (n: number) => string
  link: { href: string; text: string }
  empty: string
  items: Item[] | undefined
  className?: string
}) {
  const now = useNow(60_000)
  return (
    <DashboardCard
      title={title}
      description={items && count(items.length)}
      action={<CardLink href={link.href}>{link.text}</CardLink>}
      className={className}
    >
      {!items && <Skeleton className="h-40 rounded-lg" />}
      {items?.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
      <ul className="-mx-2 -mt-2 -mb-2 empty:hidden">
        {items?.slice(0, SHOWN).map((i) => (
          <li key={i.key}>
            <a
              {...i.link}
              title={i.title}
              className="flex items-center gap-3 rounded-[14px] p-2 outline-none compact:py-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex w-3.5 shrink-0 justify-center">{i.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{i.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{i.about}</span>
              </span>
              <time dateTime={i.at} className="shrink-0 text-xs text-subtle">
                {timeAgo(new Date(i.at).getTime(), now)}
              </time>
            </a>
          </li>
        ))}
      </ul>
    </DashboardCard>
  )
}

type Project = {
  repo: string
  ci: string | null
  openIssues: number
  closedIssues: number
  lastCommit: { title: string; at: string } | null
}

/** Name, dot and colors of a default branch's checks. */
function health(ci: string | null): [string, string, string] {
  switch (ci) {
    case 'SUCCESS':
      return ['Passing', 'bg-emerald-400', 'bg-emerald-400/15 text-emerald-300']
    case 'FAILURE':
    case 'ERROR':
      return ['Failing', 'bg-red-400', 'bg-red-400/15 text-red-300']
    case null:
      return ['No checks', 'bg-subtle', 'bg-muted text-muted-foreground']
    default:
      return ['Running', 'bg-amber-400', 'bg-amber-400/15 text-amber-300']
  }
}

/** The selected projects with their progress, CI and last commit. */
export function ProjectsTable({ projects }: { projects: Project[] | undefined }) {
  const now = useNow(60_000)
  const [search, setSearch] = useState('')
  const text = search.trim().toLowerCase()
  const shown = projects?.filter((p) => p.repo.toLowerCase().includes(text))

  return (
    <section aria-label="Projects" className="flex min-w-0 flex-col self-start rounded-2xl border bg-panel p-1">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2 pb-2.5">
        <div>
          <h2 className="text-[14px] leading-[22px] font-semibold tracking-tight">Projects</h2>
          {projects && shown && (
            <p className="text-xs text-muted-foreground">
              {shown.length === projects.length ? `${projects.length} selected` : `${shown.length} of ${projects.length}`}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-48">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects…"
              aria-label="Search projects"
              className="bg-card pl-8"
            />
          </div>
          <CardLink href="/projects">All</CardLink>
        </div>
      </header>
      {!shown && <Skeleton className="h-48 rounded-[14px]" />}
      {shown && (
        <div className="overflow-x-auto rounded-[14px] border bg-card [scrollbar-width:thin]">
          <table className="w-full min-w-[38rem] text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground *:*:h-9 *:*:px-3 *:*:font-medium *:*:whitespace-nowrap">
              <tr>
                <th className="pl-4!">Project</th>
                <th>Progress</th>
                <th>CI</th>
                <th>Last commit</th>
                <th className="pr-4! text-right">Open issues</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((p) => {
                const total = p.openIssues + p.closedIssues
                const percent = total > 0 ? Math.round((p.closedIssues / total) * 100) : null
                const [label, dot, color] = health(p.ci)
                return (
                  // The name's link covers the row.
                  <tr key={p.repo} className="relative hover:bg-muted/50 *:h-14 *:px-3 compact:*:h-10">
                    <td className="w-full max-w-0 pl-4!">
                      <div className="flex items-center gap-2.5">
                        <ProjectChip repo={p.repo} />
                        <div className="min-w-0">
                          <a
                            href={`/projects/${p.repo}`}
                            className="block truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                          >
                            {repoName(p.repo)}
                          </a>
                          <p className="truncate text-xs text-muted-foreground">{p.lastCommit?.title ?? 'No commits yet'}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      {percent === null ? (
                        <span className="text-xs text-subtle">No issues</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-19 overflow-hidden rounded-full bg-input">
                            <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
                          </div>
                          <span className="w-8 text-xs text-muted-foreground tabular-nums">{percent}%</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={cn(
                          'inline-flex h-5 items-center gap-1.5 rounded-[10px] px-1.5 text-xs font-medium whitespace-nowrap',
                          color,
                        )}
                      >
                        <span className={cn('size-1.5 rounded-full', dot)} />
                        {label}
                      </span>
                    </td>
                    <td className="text-xs whitespace-nowrap text-muted-foreground">
                      {p.lastCommit && (
                        <time dateTime={p.lastCommit.at} title={formatDateTime(p.lastCommit.at)}>
                          {timeAgo(new Date(p.lastCommit.at).getTime(), now)}
                        </time>
                      )}
                    </td>
                    <td className="pr-4! text-right text-xs tabular-nums">{p.openIssues}</td>
                  </tr>
                )
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-muted-foreground">
                    No projects match “{search.trim()}”.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
