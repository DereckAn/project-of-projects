import { useQueryClient } from '@tanstack/react-query'
import { FolderPlus, GitPullRequest } from 'lucide-react'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { repoName } from '@/lib/project'
import { cn, splitList } from '@/lib/utils'

type Option = { name: string; label: string; placeholder?: string; type?: string }

// Everything da-proj asks for besides the required fields. Empty ones are left out.
const OPTIONS: Option[] = [
  { name: 'demo', label: 'Demo URL', placeholder: 'https://…', type: 'url' },
  { name: 'age', label: 'Age', placeholder: '+2 months' },
  { name: 'cover', label: 'Cover image', placeholder: '/proj-images/cover.png' },
  { name: 'gallery', label: 'Gallery images', placeholder: '/proj-images/one.png, /proj-images/two.png' },
  { name: 'videos', label: 'YouTube videos', placeholder: 'https://…, https://…' },
]
const FEATURED: Option[] = [
  { name: 'industry', label: 'Industry', placeholder: 'Technology' },
  { name: 'timeline', label: 'Timeline', placeholder: 'Still working' },
  { name: 'details', label: 'Details', placeholder: 'Modern stack, Production ready' },
]

/** For a repo without metadata: opens the form, or links to the pull request that adds it. */
export function InitRepo({ repo, pr }: { repo: string; pr: string | null }) {
  const [open, setOpen] = useState(false)
  if (pr) {
    return (
      <a
        href={pr}
        target="_blank"
        rel="noreferrer"
        title="Merge this pull request, then refresh, to select the repo"
        className={cn(buttonVariants({ size: 'sm', variant: 'outline' }))}
      >
        <GitPullRequest className="text-emerald-400" /> Review PR
      </a>
    )
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label={`Initialize ${repoName(repo)}`}>
        <FolderPlus /> Initialize
      </Button>
      <InitDialog repo={repo} open={open} setOpen={setOpen} />
    </>
  )
}

function InitDialog({ repo, open, setOpen }: { repo: string; open: boolean; setOpen: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const [type, setType] = useState('small')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim() || undefined
    const list = (name: string) => splitList(text(name) ?? '')
    const answers = {
      title: text('title'),
      category: text('category'),
      type,
      status: text('status'),
      technologies: list('technologies'),
      demo: text('demo'),
      age: text('age'),
      images: { cover: text('cover'), gallery: list('gallery') },
      videos: list('videos'),
      ...(type === 'featured' && {
        industry: text('industry'),
        timeline: text('timeline'),
        details: list('details'),
      }),
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/projects/${repo}/init`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(answers),
      })
      if (!res.ok) throw new Error(await res.text())
      const { url } = await res.json()
      // Straight into the list: GitHub can take a moment to report a new pull request.
      queryClient.setQueryData<{ nameWithOwner: string }[]>(['repos'], (repos) =>
        repos?.map((r) => (r.nameWithOwner === repo ? { ...r, initPr: url } : r)),
      )
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const field = ({ name, label, placeholder, type }: Option, props?: React.ComponentProps<typeof Input>) => (
    <div key={name} className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`init-${name}`}>{label}</Label>
      <Input id={`init-${name}`} name={name} type={type} placeholder={placeholder} autoComplete="off" {...props} />
    </div>
  )
  const select = 'h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm'

  return (
    // Closing it mid-way wouldn't stop the server, so it stays open until there's an answer.
    <Dialog open={open} onOpenChange={(value) => !saving && setOpen(value)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Initialize {repoName(repo)}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Opens a pull request that adds the project metadata. You can select the repo once it's merged.
        </p>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          {field({ name: 'title', label: 'Title' }, { defaultValue: repoName(repo), required: true, autoFocus: true })}
          {field({ name: 'category', label: 'Category', placeholder: 'Web Development' }, { required: true })}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="init-type">Type</Label>
              <select id="init-type" value={type} onChange={(e) => setType(e.target.value)} className={select}>
                <option value="small">Small</option>
                <option value="featured">Featured</option>
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="init-status">Status</Label>
              <select id="init-status" name="status" className={select}>
                <option value="in-progress">In progress</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>
          {field(
            { name: 'technologies', label: 'Technologies', placeholder: 'React, TypeScript' },
            { required: true },
          )}
          {type === 'featured' && FEATURED.map((o) => field(o))}
          <details>
            <summary className="cursor-pointer text-sm text-muted-foreground">Optional details</summary>
            <div className="mt-3 flex flex-col gap-4">{OPTIONS.map((o) => field(o))}</div>
          </details>
          <p className="text-xs text-muted-foreground">Separate several values with commas.</p>
          {error && (
            <div role="alert">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          <Button type="submit" disabled={saving} className="self-end">
            {saving ? 'Opening pull request…' : 'Open pull request'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
