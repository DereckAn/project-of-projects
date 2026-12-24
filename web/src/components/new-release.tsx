import { Upload, X } from 'lucide-react'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { repoName } from '@/lib/project'
import { cn, fileSize } from '@/lib/utils'

/** Publishes a release of `repo` with files. Closing it keeps what was filled in. */
export function NewReleaseDialog({
  repo,
  open,
  setOpen,
  onCreated,
}: {
  repo: string
  open: boolean
  setOpen: (open: boolean) => void
  onCreated: () => void
}) {
  const [tag, setTag] = useState('')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [draft, setDraft] = useState(false)
  const [prerelease, setPrerelease] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A file chosen again replaces the earlier one with its name.
  const addFiles = (list: FileList) => {
    const added = [...list]
    setFiles((old) => [...old.filter((f) => !added.some((a) => a.name === f.name)), ...added])
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const form = new FormData()
    form.set('tag', tag)
    form.set('title', title)
    form.set('notes', notes)
    form.set('draft', String(draft))
    form.set('prerelease', String(prerelease))
    for (const f of files) form.append('files', f)
    try {
      const res = await fetch(`/api/projects/${repo}/releases`, { method: 'POST', body: form })
      if (!res.ok) throw new Error(await res.text())
      onCreated()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => setOpen(value)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New release of {repoName(repo)}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="release-tag">Tag</Label>
            <Input
              id="release-tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="v1.0.0"
              aria-describedby="release-tag-hint"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              autoFocus
              required
            />
            <p id="release-tag-hint" className="text-xs text-muted-foreground">
              A tag that doesn't exist yet is created from the default branch.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="release-title">Title</Label>
            <Input
              id="release-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Optional. The tag is used without one."
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="release-notes">Notes</Label>
            <Textarea
              id="release-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional. Markdown works."
              className="max-h-72 min-h-28"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Files</span>
            <label
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                addFiles(e.dataTransfer.files)
              }}
              className={cn(
                'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground hover:bg-muted/40 has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
                dragging && 'border-primary bg-muted/60 text-foreground',
              )}
            >
              <Upload className="size-5" />
              Drop files here or click to choose
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files)
                  // So choosing a removed file again still fires a change.
                  e.target.value = ''
                }}
              />
            </label>
            {files.length > 0 && (
              <ul className="divide-y rounded-lg ring-1 ring-foreground/10">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center gap-2 py-1 pr-1 pl-3 text-sm">
                    <span className="min-w-0 flex-1 break-all">{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{fileSize(f.size)}</span>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles((old) => old.filter((o) => o !== f))}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Check checked={draft} onChange={setDraft}>
              Draft (not public yet)
            </Check>
            <Check checked={prerelease} onChange={setPrerelease}>
              Pre-release
            </Check>
          </div>
          {error && (
            <div role="alert">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          <Button type="submit" disabled={saving || !tag.trim()} className="self-end">
            {saving ? (files.length ? 'Uploading…' : 'Saving…') : draft ? 'Save draft' : 'Publish release'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children: React.ReactNode
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-primary"
      />
      {children}
    </label>
  )
}
