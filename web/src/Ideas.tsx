import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Lightbulb, Plus } from 'lucide-react'
import { useState } from 'react'

import { AppShell, Notice, PageHeader } from '@/components/app-shell'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PersonAvatar } from '@/components/person-avatar'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { issueHref } from '@/lib/issue'
import { projectColor, repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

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
  authorAvatar: string | null
}

type NewIdea = { number: number; url: string }

const date = (iso: string) => new Date(iso).toLocaleDateString()

/** /ideas: open ideas across the selected projects, grouped by project. */
export default function IdeasPage() {
  const ideas = useQuery({ queryKey: ['ideas'], queryFn: () => getJson<Idea[]>('/api/ideas') })
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => getJson<{ repo: string }[]>('/api/projects') })
  const repos = projects.data?.map((p) => p.repo) ?? []
  const [creating, setCreating] = useState(false)
  const [saved, setSaved] = useState<(NewIdea & { repo: string }) | null>(null)
  const byRepo = new Map<string, Idea[]>()
  for (const i of ideas.data ?? []) byRepo.set(i.repo, [...(byRepo.get(i.repo) ?? []), i])

  return (
    <AppShell title="Ideas">
      <PageHeader
        title="Ideas"
        description={
          <>
            Open issues labeled <code className="font-mono">idea</code> across your selected projects.
          </>
        }
        action={
          repos.length > 0 && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New idea
            </Button>
          )
        }
      />
      {repos.length > 0 && (
        <NewIdeaDialog
          repos={repos}
          open={creating}
          setOpen={setCreating}
          onSaved={(repo, idea) => {
            setSaved({ repo, ...idea })
            setCreating(false)
          }}
        />
      )}
      {saved && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">
          Saved in {repoName(saved.repo)} as{' '}
          <a href={issueHref(saved.repo, saved.number)} className="text-emerald-400 hover:underline">
            #{saved.number}
          </a>
          .
        </p>
      )}
      {ideas.isPending && (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      )}
      {(ideas.error ?? projects.error) && (
        <Notice tone="error">{(ideas.error ?? projects.error)?.message}</Notice>
      )}
      {ideas.data?.length === 0 && projects.data && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Lightbulb className="size-6 text-muted-foreground" />
            {repos.length > 0 ? (
              <>
                <Notice>No ideas yet.</Notice>
                <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                  <Plus /> New idea
                </Button>
              </>
            ) : (
              <>
                <Notice>Ideas belong to a project, and none is selected yet.</Notice>
                <a href="/projects" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  Select projects
                </a>
              </>
            )}
          </CardContent>
        </Card>
      )}
      {ideas.data && ideas.data.length > 0 && (
        <div className="rounded-xl bg-muted/30 p-2 ring-1 ring-foreground/10">
          <div className="overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
            {[...byRepo].map(([repo, items]) => (
              <section key={repo}>
                <h2 className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-sm font-medium">
                  <span className={cn('size-2 rounded-full', projectColor(repo).dot)} />
                  <a href={`/projects/${repo}`} className="hover:underline">
                    {repoName(repo)}
                  </a>
                  <span className="text-muted-foreground tabular-nums">{items.length}</span>
                </h2>
                <ul className="divide-y border-b">
                  {items.map((i) => (
                    <li key={i.number} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm">
                      <Lightbulb className="size-4 shrink-0 self-center text-amber-400" />
                      <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">#{i.number}</span>
                      <div className="min-w-0 flex-1">
                        <a href={issueHref(i.repo, i.number)} className="font-medium hover:underline">
                          {i.title}
                        </a>
                        {i.body && (
                          <p className="mt-0.5 line-clamp-2 text-muted-foreground">{i.body}</p>
                        )}
                      </div>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <PersonAvatar login={i.author} avatarUrl={i.authorAvatar} />
                        {date(i.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground">
            {ideas.data.length} ideas in {byRepo.size} projects
          </p>
        </div>
      )}
    </AppShell>
  )
}

/** Creates an idea in one of the selected projects. Closing it keeps the draft. */
function NewIdeaDialog({
  repos,
  open,
  setOpen,
  onSaved,
}: {
  repos: string[]
  open: boolean
  setOpen: (open: boolean) => void
  onSaved: (repo: string, idea: NewIdea) => void
}) {
  const [repo, setRepo] = useState(repos[0])
  return (
    <Dialog open={open} onOpenChange={(value) => setOpen(value)}>
      {/* Stays mounted, so the draft survives closing it. */}
      <DialogContent keepMounted className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New idea</DialogTitle>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="idea-project">Project</Label>
          <select
            id="idea-project"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            className="h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
          >
            {repos.map((r) => (
              <option key={r} value={r}>
                {repoName(r)}
              </option>
            ))}
          </select>
        </div>
        <IdeaForm repo={repo} onSaved={(idea) => onSaved(repo, idea)} />
      </DialogContent>
    </Dialog>
  )
}

/** Saves an idea in `repo`, then refreshes what lists it. Links to it unless `onSaved` is given. */
export function IdeaForm({ repo, onSaved }: { repo: string; onSaved?: (idea: NewIdea) => void }) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<NewIdea | null>(null)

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
      const idea = await res.json()
      if (onSaved) onSaved(idea)
      else setSaved(idea)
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
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="idea-title">Idea</Label>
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
  )
}
