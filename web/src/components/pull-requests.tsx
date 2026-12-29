import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GitMergeIcon, GitPullRequestIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { getJson, send, useNow, useOwner } from '@/api'
import { ProjectChip } from '@/components/app-shell'
import { DashboardCard } from '@/components/dashboard-card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/calendar'
import { pullHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn, timeAgo } from '@/lib/utils'

// Matches pulls::OpenPull in crates/core.
type OpenPull = {
  repo: string
  number: number
  title: string
  updatedAt: string
  author: string | null
  isDraft: boolean
  /** The commit to merge, so nothing pushed since is merged unseen. */
  sha: string
  mergeState: string
  checks: string | null
  method: string
}

const CHECKS: Record<string, [string, string]> = {
  SUCCESS: ['Checks passed', 'text-emerald-400'],
  FAILURE: ['Checks failed', 'text-red-400'],
  ERROR: ['Checks failed', 'text-red-400'],
  PENDING: ['Checks running', 'text-amber-400'],
  EXPECTED: ['Checks running', 'text-amber-400'],
}

/** Why it can't be merged now, if GitHub said so. */
function blocked(p: OpenPull): string | null {
  if (p.isDraft) return 'Draft'
  if (p.mergeState === 'DIRTY') return 'Has conflicts'
  if (p.mergeState === 'BEHIND') return 'Branch out of date'
  return p.mergeState === 'BLOCKED' ? 'Waiting for a review or a check' : null
}

/** Every open pull request of the selected projects, or of `repo`, to merge from here. */
export function PullRequests({ repo, className }: { repo: string; className?: string }) {
  const pulls = useQuery({ queryKey: ['pulls'], queryFn: () => getJson<OpenPull[]>('/api/pulls') })
  const shown = pulls.data?.filter((p) => !repo || p.repo === repo)
  return (
    <DashboardCard title="Pull requests" description={shown && `${shown.length} open`} className={className}>
      {pulls.isPending && <Skeleton className="h-14 rounded-lg" />}
      {pulls.error && <p className="text-sm text-destructive">{pulls.error.message}</p>}
      {shown?.length === 0 && <p className="text-sm text-muted-foreground">No open pull requests.</p>}
      <ul className="-my-3 max-h-96 divide-y overflow-y-auto [scrollbar-width:thin] empty:hidden">
        {shown?.map((p) => (
          // A new commit starts over, also when it was about to be merged.
          <PullRow key={`${p.repo} ${p.number} ${p.sha}`} pull={p} />
        ))}
      </ul>
    </DashboardCard>
  )
}

function PullRow({ pull: p }: { pull: OpenPull }) {
  const queryClient = useQueryClient()
  const now = useNow(60_000)
  const owner = useOwner()
  const [sure, setSure] = useState(false)
  const merge = useMutation({
    mutationFn: () =>
      send(`/api/projects/${p.repo}/pulls/${p.number}/merge`, 'PUT', { sha: p.sha, method: p.method }),
    onSuccess: () => queryClient.invalidateQueries(),
    onSettled: () => setSure(false),
  })
  const reason = blocked(p)
  const [checks, color] = (p.checks && CHECKS[p.checks]) || ['No checks', 'text-muted-foreground']
  const passed = !p.checks || p.checks === 'SUCCESS'

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm compact:py-1.5">
      <ProjectChip repo={p.repo} />
      <div className="min-w-0 flex-1">
        <a href={pullHref(p.repo, p.number)} title={p.title} className="block truncate font-medium hover:underline">
          {p.title}
        </a>
        <p className="truncate text-xs text-muted-foreground">
          {repoName(p.repo)} #{p.number} · {p.author ?? 'unknown'} ·{' '}
          <time dateTime={p.updatedAt} title={formatDateTime(p.updatedAt)}>
            {timeAgo(new Date(p.updatedAt).getTime(), now)}
          </time>
        </p>
      </div>
      <span className="flex shrink-0 flex-col items-end text-xs max-sm:order-1 max-sm:w-full max-sm:flex-row max-sm:gap-3 max-sm:pl-11">
        <span className={color}>{checks}</span>
        {reason && <span className="text-amber-400">{reason}</span>}
      </span>
      {merge.isSuccess ? (
        <span role="status" className="flex items-center gap-1.5 text-xs text-violet-400">
          <GitMergeIcon className="size-3.5" /> Merged
        </span>
      ) : (
        owner && (
          <Button
            size="sm"
            variant={sure ? 'default' : 'outline'}
            disabled={reason !== null || merge.isPending}
            aria-label={`${sure ? 'Confirm: merge' : 'Merge'} ${repoName(p.repo)} #${p.number}`}
            onClick={(e) => {
              if (!sure) setSure(true)
              // The second click of a double-click isn't a yes.
              else if (e.detail < 2) merge.mutate()
            }}
            onBlur={() => setSure(false)}
            className={cn(sure && !passed && 'bg-amber-400 hover:bg-amber-400/80')}
          >
            {sure ? <GitMergeIcon /> : <GitPullRequestIcon />}
            {merge.isPending ? 'Merging…' : !sure ? 'Merge' : passed ? 'Confirm merge' : 'Merge anyway'}
          </Button>
        )
      )}
      {merge.isError && (
        <p role="alert" className="order-1 w-full text-xs text-destructive">
          {merge.error.message}
        </p>
      )}
    </li>
  )
}
