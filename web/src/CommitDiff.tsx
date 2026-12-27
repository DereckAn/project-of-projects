import { useQuery } from '@tanstack/react-query'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'

import { AppShell, Notice } from '@/components/app-shell'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PersonAvatar } from '@/components/person-avatar'
import { Skeleton } from '@/components/ui/skeleton'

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

type FileDiff = {
  filename: string
  previousFilename: string | null
  status: string
  additions: number
  deletions: number
  patch: string | null
}

const STATUS_STYLE: Record<string, string> = {
  added: 'bg-emerald-400/15 text-emerald-300',
  removed: 'bg-red-400/15 text-red-300',
  renamed: 'bg-sky-400/15 text-sky-300',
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
          {diff.date && <span>{new Date(diff.date).toLocaleString()}</span>}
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
      <div className="flex flex-col gap-4">
        {diff.files.map((f) => (
          <File key={f.filename} file={f} />
        ))}
      </div>
    </>
  )
}

function File({ file }: { file: FileDiff }) {
  return (
    <Card className="gap-0 py-0">
      <details open>
        <summary className="flex cursor-pointer items-center gap-2 border-b bg-muted/50 px-4 py-2 text-sm">
          <Badge className={STATUS_STYLE[file.status] ?? 'bg-muted text-muted-foreground'}>
            {file.status}
          </Badge>
          <span className="font-mono break-all">
            {file.previousFilename && `${file.previousFilename} → `}
            {file.filename}
          </span>
          <span className="ml-auto shrink-0">
            <Stat add={file.additions} del={file.deletions} />
          </span>
        </summary>
        {file.patch ? (
          <pre className="overflow-x-auto py-1 font-mono text-xs leading-5">
            {file.patch.split('\n').map((line, i) => (
              <div key={i} className={`px-4 ${lineStyle(line)}`}>
                {line || ' '}
              </div>
            ))}
          </pre>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">No diff shown (binary or too large).</p>
        )}
      </details>
    </Card>
  )
}

function lineStyle(line: string): string {
  if (line.startsWith('@@')) return 'bg-sky-500/10 text-sky-300'
  if (line.startsWith('+')) return 'bg-emerald-500/10 text-emerald-200'
  if (line.startsWith('-')) return 'bg-red-500/10 text-red-200'
  return 'text-muted-foreground'
}

function Stat({ add, del }: { add: number; del: number }) {
  return (
    <span className="font-mono text-xs">
      <span className="text-emerald-400">+{add}</span> <span className="text-red-400">−{del}</span>
    </span>
  )
}
