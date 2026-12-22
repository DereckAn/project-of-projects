import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Lightbulb } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'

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

/** /ideas: open ideas across the selected projects. */
export default function IdeasPage() {
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => getJson<Idea[]>('/api/ideas') })

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">Ideas</h1>
        <p className="mb-6 text-sm text-muted-foreground">
          Open issues labeled <code className="font-mono">idea</code> in your selected projects. Add
          one from a project's Ideas tab.
        </p>
        {ideas.isPending && (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-16 rounded-xl" />
            ))}
          </div>
        )}
        {ideas.isError && <Notice tone="error">{ideas.error.message}</Notice>}
        {ideas.data?.length === 0 && (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
              <Lightbulb className="size-6 text-muted-foreground" />
              <Notice>No ideas yet, or no projects selected.</Notice>
            </CardContent>
          </Card>
        )}
        {ideas.data && ideas.data.length > 0 && (
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {ideas.data.map((i) => (
                <li key={`${i.repo}#${i.number}`} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <a
                      href={i.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium hover:underline"
                    >
                      {i.title}
                    </a>
                    <a
                      href={`/projects/${i.repo}`}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      {i.repo.split('/')[1]} #{i.number}
                    </a>
                    <span className="text-xs text-muted-foreground">{date(i.createdAt)}</span>
                  </div>
                  {i.body && (
                    <p className="mt-1 line-clamp-3 text-sm whitespace-pre-wrap text-muted-foreground">
                      {i.body}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </AppShell>
  )
}

/** Quick form on a project page; refreshes that project's activity after saving. */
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
    <Card>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="idea-title">New idea</Label>
            <Input
              id="idea-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What's the idea?"
              required
            />
          </div>
          <Textarea
            aria-label="Details (optional)"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Details (optional)"
            rows={2}
          />
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? 'Saving…' : 'Add idea'}
            </Button>
            {saved && (
              <a
                href={saved.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm text-emerald-400 hover:underline"
              >
                Saved as #{saved.number} <ExternalLink className="size-3.5" />
              </a>
            )}
            {error && <Notice tone="error">{error}</Notice>}
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
