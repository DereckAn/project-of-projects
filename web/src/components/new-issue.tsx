import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { LabelBadge } from '@/components/issue-row'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getJson } from '@/api'
import { issueHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

/** Creates an issue in `repo`, then goes to its page. Closing it keeps the draft. */
export function NewIssueDialog({
  repo,
  open,
  setOpen,
}: {
  repo: string
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const labels = useQuery({
    queryKey: ['labels', repo],
    queryFn: () => getJson<{ name: string; color: string }[]>(`/api/projects/${repo}/labels`),
    enabled: open,
  })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${repo}/issues`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, body, labels: chosen }),
      })
      if (!res.ok) throw new Error(await res.text())
      const { number } = await res.json()
      // Stays disabled while the page loads, so a second click can't create a duplicate.
      window.location.href = issueHref(repo, number)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const toggle = (name: string) =>
    setChosen((old) => (old.includes(name) ? old.filter((l) => l !== name) : [...old, name]))

  return (
    <Dialog open={open} onOpenChange={(value) => setOpen(value)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New issue in {repoName(repo)}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="issue-title">Title</Label>
            <Input
              id="issue-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoComplete="off"
              autoFocus
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="issue-body">Description</Label>
            <Textarea
              id="issue-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Optional. Markdown works."
              className="max-h-72 min-h-28"
            />
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Labels</legend>
            {labels.isPending && <Notice>Loading labels…</Notice>}
            {labels.isError && <Notice tone="error">{labels.error.message}</Notice>}
            {labels.data?.length === 0 && <Notice>This repo has no labels.</Notice>}
            <div className="flex flex-wrap gap-1.5">
              {labels.data?.map((l) => (
                <button
                  key={l.name}
                  type="button"
                  aria-pressed={chosen.includes(l.name)}
                  onClick={() => toggle(l.name)}
                  className={cn(
                    'rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    chosen.includes(l.name) ? 'bg-muted ring-1 ring-foreground/60' : 'opacity-70 hover:opacity-100',
                  )}
                >
                  <LabelBadge label={l} />
                </button>
              ))}
            </div>
          </fieldset>
          {error && (
            <div role="alert">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          <Button type="submit" disabled={saving || !title.trim()} className="self-end">
            {saving ? 'Creating…' : 'Create issue'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
