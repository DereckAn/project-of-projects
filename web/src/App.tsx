import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

// Matches gh::Repo in crates/core.
type Repo = {
  nameWithOwner: string
  description: string | null
  updatedAt: string
  isPrivate: boolean
  initialized: boolean
  cover: string | null
}

// Matches GET /api/projects.
type Project = { repo: string; added: string; pinned: boolean }

type Filter = 'all' | 'selected' | 'uninitialized'

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

async function send(url: string, method: 'POST' | 'DELETE', body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(await res.text())
}

// ponytail: only public covers load until the image proxy (#18) serves private ones.
function coverUrl(repo: Repo): string | null {
  if (!repo.cover || repo.isPrivate) return null
  return `https://raw.githubusercontent.com/${repo.nameWithOwner}/HEAD/${repo.cover.replace(/^\//, '')}`
}

export default function App() {
  const repos = useQuery({ queryKey: ['repos'], queryFn: () => getJson<Repo[]>('/api/repos') })
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => getJson<Project[]>('/api/projects'),
  })
  const [filter, setFilter] = useState<Filter>('all')
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  // Bypasses the server's GitHub cache, then shows the fresh list.
  async function refresh() {
    setRefreshing(true)
    try {
      queryClient.setQueryData(['repos'], await getJson<Repo[]>('/api/repos?refresh=1'))
    } finally {
      setRefreshing(false)
    }
  }

  const selected = new Set(projects.data?.map((p) => p.repo))
  const all = repos.data ?? []
  const counts: Record<Filter, number> = {
    all: all.length,
    selected: all.filter((r) => selected.has(r.nameWithOwner)).length,
    uninitialized: all.filter((r) => !r.initialized).length,
  }
  const shown = all.filter((r) =>
    filter === 'selected'
      ? selected.has(r.nameWithOwner)
      : filter === 'uninitialized'
        ? !r.initialized
        : true,
  )
  const error = repos.error ?? projects.error

  return (
    <main className="mx-auto max-w-6xl p-8 font-sans">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">project-of-projects</h1>
        <button
          onClick={refresh}
          disabled={refreshing}
          className="rounded border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-40"
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {(repos.isPending || projects.isPending) && <p className="text-gray-500">Loading repos…</p>}
      {error && <p className="whitespace-pre-wrap text-red-600">{error.message}</p>}
      {repos.data && projects.data && (
        <>
          <div className="mb-6 flex gap-2" role="group" aria-label="Filter repos">
            {(
              [
                ['all', 'All'],
                ['selected', 'Selected'],
                ['uninitialized', 'Not initialized'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                aria-pressed={filter === key}
                className={`rounded-full border px-3 py-1 text-sm ${
                  filter === key
                    ? 'border-gray-900 bg-gray-900 text-white'
                    : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                }`}
              >
                {label} <span className="opacity-60">{counts[key]}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 && <p className="text-gray-500">Nothing here.</p>}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((r) => (
              <Card key={r.nameWithOwner} repo={r} selected={selected.has(r.nameWithOwner)} />
            ))}
          </ul>
        </>
      )}
    </main>
  )
}

function Card({ repo, selected }: { repo: Repo; selected: boolean }) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: () =>
      selected
        ? send(`/api/projects/${repo.nameWithOwner}`, 'DELETE')
        : send('/api/projects', 'POST', { repo: repo.nameWithOwner }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = coverFailed ? null : coverUrl(repo)
  const name = repo.nameWithOwner.split('/')[1]

  return (
    <li
      className={`flex flex-col overflow-hidden rounded-lg border ${
        selected ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-200'
      }`}
    >
      <div className="aspect-video bg-gray-100">
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            onError={() => setCoverFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-3xl font-semibold text-gray-300">
            {name.slice(0, 2).toUpperCase()}
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-medium break-all">{name}</h2>
          <span
            className={`shrink-0 rounded px-2 py-0.5 text-xs ${
              repo.initialized ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
            }`}
          >
            {repo.initialized ? 'Initialized' : 'Not initialized'}
          </span>
        </div>
        {repo.description && <p className="text-sm text-gray-600">{repo.description}</p>}
        <p className="text-xs text-gray-500">
          Updated {new Date(repo.updatedAt).toLocaleDateString()}
          {repo.isPrivate && ' · private'}
        </p>
        {!repo.initialized && <InitCommand repo={repo.nameWithOwner} />}
        {toggle.isError && (
          <p className="text-xs whitespace-pre-wrap text-red-600">{toggle.error.message}</p>
        )}
        <button
          onClick={() => toggle.mutate()}
          disabled={!repo.initialized || toggle.isPending}
          title={repo.initialized ? undefined : 'Run the init command first'}
          className={`mt-auto rounded px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
            selected
              ? 'border border-gray-300 text-gray-700 hover:bg-gray-100'
              : 'bg-gray-900 text-white hover:bg-gray-700'
          }`}
        >
          {toggle.isPending ? '…' : selected ? 'Unselect' : 'Select'}
        </button>
      </div>
    </li>
  )
}

function InitCommand({ repo }: { repo: string }) {
  const [copied, setCopied] = useState(false)
  const command = `gh repo clone ${repo} && cd ${repo.split('/')[1]} && bunx da-proj --init`

  return (
    <div className="flex items-center gap-2 rounded bg-gray-50 p-2">
      <code className="flex-1 truncate text-xs text-gray-700" title={command}>
        {command}
      </code>
      <button
        onClick={async () => {
          await navigator.clipboard.writeText(command)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
        className="shrink-0 rounded border border-gray-300 px-2 py-0.5 text-xs hover:bg-gray-100"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
