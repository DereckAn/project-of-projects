import { useQuery } from '@tanstack/react-query'

// Matches gh::Repo in crates/core.
type Repo = {
  nameWithOwner: string
  description: string | null
  updatedAt: string
  isPrivate: boolean
  initialized: boolean
  cover: string | null
}

async function fetchRepos(): Promise<Repo[]> {
  const res = await fetch('/api/repos')
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export default function App() {
  const repos = useQuery({ queryKey: ['repos'], queryFn: fetchRepos })

  return (
    <main className="mx-auto max-w-3xl p-8 font-sans">
      <h1 className="mb-6 text-2xl font-semibold">project-of-projects</h1>
      {repos.isPending && <p className="text-gray-500">Loading repos…</p>}
      {repos.isError && <p className="text-red-600">{repos.error.message}</p>}
      {repos.data && (
        <>
          <p className="mb-3 text-sm text-gray-500">
            {repos.data.length} repos, {repos.data.filter((r) => r.initialized).length} initialized
          </p>
          <ul className="divide-y divide-gray-200 rounded border border-gray-200">
            {repos.data.map((r) => (
              <li key={r.nameWithOwner} className="flex items-center gap-2 px-4 py-2">
                <span>{r.nameWithOwner}</span>
                {r.isPrivate && <span className="text-xs text-gray-500">private</span>}
                {!r.initialized && (
                  <span className="ml-auto rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                    Not initialized
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
