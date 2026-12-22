import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { getJson } from './api'

// Matches ideas::Idea in crates/core.
type Idea = {
  repo: string
  number: number
  title: string
  body: string
  url: string
  createdAt: string
  author: string | null
}

const date = (iso: string) => new Date(iso).toLocaleDateString()

/// /ideas: open ideas across the selected projects.
export default function IdeasPage() {
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => getJson<Idea[]>('/api/ideas') })

  return (
    <main className="mx-auto max-w-4xl p-8 font-sans">
      <a href="/" className="text-sm text-gray-500 hover:underline">
        ← All projects
      </a>
      <h1 className="mt-4 mb-1 text-2xl font-semibold">Ideas</h1>
      <p className="mb-6 text-sm text-gray-500">
        Open issues labeled <code>idea</code> in your selected projects. Add one from a project's
        Ideas tab.
      </p>
      {ideas.isPending && <p className="text-gray-500">Loading ideas…</p>}
      {ideas.isError && <p className="whitespace-pre-wrap text-red-600">{ideas.error.message}</p>}
      {ideas.data?.length === 0 && (
        <p className="text-gray-500">No ideas yet, or no projects selected.</p>
      )}
      {ideas.data && ideas.data.length > 0 && (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
          {ideas.data.map((i) => (
            <li key={`${i.repo}#${i.number}`} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <a href={i.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                  {i.title}
                </a>
                <a href={`/projects/${i.repo}`} className="text-xs text-gray-500 hover:underline">
                  {i.repo.split('/')[1]} #{i.number}
                </a>
                <span className="text-xs text-gray-400">{date(i.createdAt)}</span>
              </div>
              {i.body && (
                <p className="mt-1 line-clamp-3 text-sm whitespace-pre-wrap text-gray-600">{i.body}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

/// Quick form on a project page; refreshes that project's activity after saving.
export function IdeaForm({ repo }: { repo: string }) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ number: number; url: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${repo}/ideas`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, body }),
      })
      if (!res.ok) throw new Error(await res.text())
      setSaved(await res.json())
      setTitle('')
      setBody('')
      // The server cleared its cache on create, so these refetch fresh data.
      await queryClient.invalidateQueries({ queryKey: ['activity', repo] })
      await queryClient.invalidateQueries({ queryKey: ['ideas'] })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="mb-4 flex flex-col gap-2 rounded-lg border border-gray-200 p-4">
      <label className="text-sm font-medium text-gray-700" htmlFor="idea-title">
        New idea
      </label>
      <input
        id="idea-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What's the idea?"
        required
        className="rounded border border-gray-300 px-3 py-1.5 text-sm"
      />
      <textarea
        aria-label="Details (optional)"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Details (optional)"
        rows={2}
        className="rounded border border-gray-300 px-3 py-1.5 text-sm"
      />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving || !title.trim()}
          className="rounded bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Add idea'}
        </button>
        {saved && (
          <a href={saved.url} target="_blank" rel="noreferrer" className="text-sm text-green-700 hover:underline">
            Saved as #{saved.number} ↗
          </a>
        )}
        {error && <p className="text-sm whitespace-pre-wrap text-red-600">{error}</p>}
      </div>
    </form>
  )
}
