import { GithubLogoIcon } from '@phosphor-icons/react'

import { PullRow } from '@/components/pull-requests'
import { RepoCover } from '@/components/repo-cover'
import { StatusIcon } from '@/components/status-icon'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useBoard } from '@/lib/board'
import { issueHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { usePulls } from '@/lib/pulls'
import { cn } from '@/lib/utils'

/** How many issues and pull requests a card shows; the project's page has the rest. */
const ISSUES = 5
const PULLS = 3

type Project = { repo: string; cover: string | null; openIssues: number; openPullRequests: number }

/** A card per project: its cover, what to work on and what to merge. `projects` is undefined while loading. */
export function ProjectCards({ projects, className }: { projects: Project[] | undefined; className?: string }) {
  return (
    <ul className={cn('grid gap-4', projects?.length !== 1 && 'lg:grid-cols-2', className)}>
      {!projects && Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-72 rounded-2xl" />)}
      {projects?.map((p) => (
        <ProjectCard key={p.repo} project={p} />
      ))}
    </ul>
  )
}

function ProjectCard({ project: { repo, cover, openIssues, openPullRequests } }: { project: Project }) {
  const board = useBoard()
  const pulls = usePulls()
  const name = repoName(repo)
  const open = board.data?.cards.filter((c) => c.repo === repo && c.status !== 'done')
  // What's in progress first; each part keeps the board's order, the last updated first.
  const issues = open && [
    ...open.filter((c) => c.status === 'in-progress'),
    ...open.filter((c) => c.status !== 'in-progress'),
  ]
  const toMerge = pulls.data?.filter((p) => p.repo === repo)

  return (
    <li className="flex min-w-0 flex-col rounded-2xl bg-card ring-1 ring-border">
      <div className="flex flex-1 gap-5 p-5 max-sm:flex-col">
        <a
          href={`/projects/${repo}`}
          aria-label={`Open ${name}`}
          className="aspect-video shrink-0 self-start overflow-hidden rounded-xl bg-muted ring-1 ring-border outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:w-full sm:w-2/5 sm:max-w-md"
        >
          <RepoCover repo={repo} cover={cover} />
        </a>
        <div className="min-w-0 flex-1">
          <header className="mb-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-[14px] leading-[22px] font-semibold tracking-tight">
                <a href={`/projects/${repo}`} className="hover:underline">
                  {name}
                </a>
              </h2>
              <a href={`/projects/${repo}?tab=issues`} className="text-xs text-muted-foreground hover:text-foreground">
                {openIssues} open {openIssues === 1 ? 'issue' : 'issues'}
              </a>
            </div>
            <a
              href={`https://github.com/${repo}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`${name} on GitHub`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <GithubLogoIcon /> GitHub
            </a>
          </header>
          {board.isPending && <Skeleton className="h-32 rounded-lg" />}
          {issues?.length === 0 && <p className="text-sm text-muted-foreground">No open issues.</p>}
          <ul className="-mx-2 empty:hidden">
            {issues?.slice(0, ISSUES).map((i) => (
              <li key={i.number}>
                <a
                  href={issueHref(repo, i.number)}
                  title={i.title}
                  className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm outline-none compact:py-0.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <StatusIcon status={i.status} />
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                  <span className="shrink-0 font-mono text-xs text-subtle">#{i.number}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="border-t px-5 py-3">
        {pulls.isPending && <Skeleton className="h-10 rounded-lg" />}
        {toMerge?.length === 0 && <p className="text-xs text-muted-foreground">No pull requests to merge.</p>}
        <ul className="-my-3 divide-y empty:hidden">
          {toMerge?.slice(0, PULLS).map((p) => (
            <PullRow key={`${p.number} ${p.sha}`} pull={p} inProject />
          ))}
        </ul>
        {openPullRequests > PULLS && (
          <a
            href={`/projects/${repo}?tab=prs`}
            className="mt-3 block text-xs text-muted-foreground hover:text-foreground"
          >
            All {openPullRequests} pull requests
          </a>
        )}
      </div>
    </li>
  )
}
