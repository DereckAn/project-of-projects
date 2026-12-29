import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { LabelBadge } from '@/components/issue-row'
import { type Status } from '@/components/status-icon'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { change, getJson, send } from '@/api'
import { issueHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

/**
 * Creates an issue in `repo`, or in the one chosen from `repos`, then goes to its page.
 * With `status` it goes on the project board with that status, and `onCreated` runs
 * instead. Closing it keeps the draft.
 */
export function NewIssueDialog({
  repo: initialRepo,
  repos = [initialRepo],
  status,
  onCreated,
  open,
  setOpen,
}: {
  repo: string
  repos?: string[]
  status?: Status
  onCreated?: () => void
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const [repo, setRepo] = useState(initialRepo)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Created, but something after that failed. */
  const [created, setCreated] = useState<{ number: number; href: string } | null>(null)
  const labels = useQuery({
    queryKey: ['labels', repo],
    queryFn: () => getJson<{ name: string; color: string }[]>(`/api/projects/${repo}/labels`),
    enabled: open,
  })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    // Enter submits too, when the button is gone.
    if (created) return
    setSaving(true)
    setError(null)
    try {
      const res = await change(`/api/projects/${repo}/issues`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, body, labels: chosen }),
      })
      if (!res.ok) throw new Error(await res.text())
      const { number } = await res.json()
      if (status) {
        try {
          await send(`/api/projects/${repo}/issues/${number}/status`, 'PUT', { status })
        } catch (err) {
          // It exists now, so trying again would create it twice.
          setCreated({ number, href: issueHref(repo, number) })
          throw new Error(`Created as #${number}, but its status couldn't be set: ${(err as Error).message}`)
        }
      }
      if (onCreated) return onCreated()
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
          <DialogTitle>New issue{repos.length === 1 && ` in ${repoName(repo)}`}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          {repos.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="issue-repo">Project</Label>
              <select
                id="issue-repo"
                value={repo}
                onChange={(e) => {
                  setRepo(e.target.value)
                  // Each repo has its own labels.
                  setChosen([])
                }}
                className="h-8 field-select text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {repos.map((r) => (
                  <option key={r} value={r}>
                    {repoName(r)}
                  </option>
                ))}
              </select>
            </div>
          )}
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
          {created ? (
            <a href={created.href} className={cn(buttonVariants(), 'self-end')}>
              Open #{created.number}
            </a>
          ) : (
            <Button type="submit" disabled={saving || !title.trim()} className="self-end">
              {saving ? 'Creating…' : 'Create issue'}
            </Button>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
