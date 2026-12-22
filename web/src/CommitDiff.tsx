import { useQuery } from '@tanstack/react-query'

import { getJson } from './api'

// Matches activity::CommitDiff in crates/core.
type CommitDiff = {
  sha: string
  message: string
  author: string | null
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
  added: 'bg-green-100 text-green-800',
  removed: 'bg-red-100 text-red-800',
  renamed: 'bg-blue-100 text-blue-800',
}

export default function CommitDiffPage({ repo, sha }: { repo: string; sha: string }) {
  const diff = useQuery({
    queryKey: ['commit', repo, sha],
    queryFn: () => getJson<CommitDiff>(`/api/projects/${repo}/commits/${sha}`),
  })

  return (
    <main className="mx-auto max-w-6xl p-8 font-sans">
      <a href={`/projects/${repo}`} className="text-sm text-gray-500 hover:underline">
        ← {repo}
      </a>
      {diff.isPending && <p className="mt-6 text-gray-500">Loading commit…</p>}
      {diff.isError && <p className="mt-6 whitespace-pre-wrap text-red-600">{diff.error.message}</p>}
      {diff.data && <Diff diff={diff.data} />}
    </main>
  )
}

function Diff({ diff }: { diff: CommitDiff }) {
  const [title, ...body] = diff.message.split('\n')

  return (
    <>
      <header className="mt-4 mb-6 border-b border-gray-200 pb-4">
        <h1 className="text-xl font-semibold">{title}</h1>
        {body.join('\n').trim() && (
          <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-gray-600">
            {body.join('\n').trim()}
          </pre>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-gray-500">
          <code>{diff.sha.slice(0, 7)}</code>
          {diff.author && <span>{diff.author}</span>}
          {diff.date && <span>{new Date(diff.date).toLocaleString()}</span>}
          <span>
            {diff.files.length} files <Stat add={diff.additions} del={diff.deletions} />
          </span>
          <a href={diff.url} target="_blank" rel="noreferrer" className="hover:underline">
            View on GitHub ↗
          </a>
        </p>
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
    <details open className="overflow-hidden rounded-lg border border-gray-200">
      <summary className="flex cursor-pointer items-center gap-2 bg-gray-50 px-4 py-2 text-sm">
        <span
          className={`rounded px-1.5 py-0.5 text-xs ${STATUS_STYLE[file.status] ?? 'bg-gray-200 text-gray-700'}`}
        >
          {file.status}
        </span>
        <span className="font-mono break-all">
          {file.previousFilename && `${file.previousFilename} → `}
          {file.filename}
        </span>
        <span className="ml-auto shrink-0">
          <Stat add={file.additions} del={file.deletions} />
        </span>
      </summary>
      {file.patch ? (
        <pre className="overflow-x-auto text-xs leading-5">
          {file.patch.split('\n').map((line, i) => (
            <div key={i} className={`px-4 ${lineStyle(line)}`}>
              {line || ' '}
            </div>
          ))}
        </pre>
      ) : (
        <p className="px-4 py-3 text-sm text-gray-500">No diff shown (binary or too large).</p>
      )}
    </details>
  )
}

function lineStyle(line: string): string {
  if (line.startsWith('@@')) return 'bg-blue-50 text-blue-700'
  if (line.startsWith('+')) return 'bg-green-50 text-green-900'
  if (line.startsWith('-')) return 'bg-red-50 text-red-900'
  return ''
}

function Stat({ add, del }: { add: number; del: number }) {
  return (
    <span className="font-mono text-xs">
      <span className="text-green-700">+{add}</span> <span className="text-red-700">−{del}</span>
    </span>
  )
}
