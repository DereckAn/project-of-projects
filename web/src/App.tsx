import { useQuery } from '@tanstack/react-query'

async function fetchRepos(): Promise<string[]> {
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
          <p className="mb-3 text-sm text-gray-500">{repos.data.length} repos</p>
          <ul className="divide-y divide-gray-200 rounded border border-gray-200">
            {repos.data.map((name) => (
              <li key={name} className="px-4 py-2">
                {name}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}
