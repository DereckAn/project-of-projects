import { useQuery } from '@tanstack/react-query'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'

import { AppShell, Notice } from '@/components/app-shell'
import { type FileDiff, FileDiffs, Stat } from '@/components/file-diff'
import { buttonVariants } from '@/components/ui/button'
import { PersonAvatar } from '@/components/person-avatar'
import { Skeleton } from '@/components/ui/skeleton'

import { formatDateTime } from '@/lib/calendar'
import { repoName } from '@/lib/project'

import { getJson } from './api'

// Matches activity::CommitDiff in crates/core.
type CommitDiff = {
  sha: string
  message: string
  author: string | null
  authorAvatar: string | null
  date: string | null
  url: string
  additions: number
  deletions: number
  files: FileDiff[]
}

export default function CommitDiffPage({ repo, sha }: { repo: string; sha: string }) {
  const diff = useQuery({
    queryKey: ['commit', repo, sha],
    queryFn: () => getJson<CommitDiff>(`/api/projects/${repo}/commits/${sha}`),
  })

  return (
    <AppShell
      title={
        <span className="text-muted-foreground">
          <a href="/projects" className="hover:text-foreground">
            Projects
          </a>{' '}
          /{' '}
          <a href={`/projects/${repo}`} className="hover:text-foreground">
            {repoName(repo)}
          </a>{' '}
          / <span className="font-mono text-foreground">{sha.slice(0, 7)}</span>
        </span>
      }
    >
      {diff.isPending && (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-7 w-96" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="mt-4 h-80 w-full rounded-xl" />
        </div>
      )}
      {diff.isError && (
        <Notice tone="error">{diff.error.message}</Notice>
      )}
      {diff.data && <Diff diff={diff.data} />}
    </AppShell>
  )
}

function Diff({ diff }: { diff: CommitDiff }) {
  const [title, ...rest] = diff.message.split('\n')
  const body = rest.join('\n').trim()

  return (
    <>
      <header className="mb-6 border-b pb-4">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {body && (
          <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-muted-foreground">{body}</pre>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
          <code className="font-mono">{diff.sha.slice(0, 7)}</code>
          {diff.author && (
            <span className="inline-flex items-center gap-1.5">
              <PersonAvatar login={diff.author} avatarUrl={diff.authorAvatar} />
              {diff.author}
            </span>
          )}
          {diff.date && <span>{formatDateTime(diff.date)}</span>}
          <span>
            {diff.files.length} files <Stat add={diff.additions} del={diff.deletions} />
          </span>
          <a
            href={diff.url}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            View on GitHub <ArrowSquareOutIcon />
          </a>
        </div>
      </header>
      <FileDiffs files={diff.files} />
    </>
  )
}
