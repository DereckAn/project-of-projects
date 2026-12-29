import { useQueryClient } from '@tanstack/react-query'
import { FolderPlusIcon, GitPullRequestIcon, XIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { change, uploadError, useConnection } from '@/api'
import { Notice } from '@/components/app-shell'
import { DropZone } from '@/components/drop-zone'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { repoName } from '@/lib/project'
import { cn, fileSize, mergeFiles, splitList } from '@/lib/utils'

type Option = { name: string; label: string; placeholder?: string; type?: string }

// Everything da-proj asks for besides the required fields. Empty ones are left out.
const OPTIONS: Option[] = [
  { name: 'demo', label: 'Demo URL', placeholder: 'https://…', type: 'url' },
  { name: 'age', label: 'Age', placeholder: '+2 months' },
  { name: 'videos', label: 'YouTube videos', placeholder: 'https://…, https://…' },
]
const FEATURED: Option[] = [
  { name: 'industry', label: 'Industry', placeholder: 'Technology' },
  { name: 'timeline', label: 'Timeline', placeholder: 'Still working' },
  { name: 'details', label: 'Details', placeholder: 'Modern stack, Production ready' },
]

/** For a repo without metadata: opens the form, or links to the pull request that adds it. */
export function InitRepo({ repo, pr, isPrivate }: { repo: string; pr: string | null; isPrivate: boolean }) {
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
        <GitPullRequestIcon className="text-emerald-400" /> Review PR
      </a>
    )
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label={`Initialize ${repoName(repo)}`}>
        <FolderPlusIcon /> Initialize
      </Button>
      <InitDialog repo={repo} isPrivate={isPrivate} open={open} setOpen={setOpen} />
    </>
  )
}

function InitDialog({
  repo,
  isPrivate,
  open,
  setOpen,
}: {
  repo: string
  isPrivate: boolean
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const portfolioKeys = useConnection().data?.portfolioKeys
  const [type, setType] = useState('small')
  const [cover, setCover] = useState<File[]>([])
  const [gallery, setGallery] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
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
      videos: list('videos'),
      // Only written to leave it out. The portfolio never shows private repos.
      portfolio: isPrivate || form.has('portfolio') ? undefined : false,
      ...(type === 'featured' && {
        industry: text('industry'),
        timeline: text('timeline'),
        details: list('details'),
      }),
    }
    const size = [...cover, ...gallery].reduce((sum, f) => sum + f.size, 0)
    if (size > MAX_IMAGES) {
      setError(`The images are ${fileSize(size)} together. The limit is ${fileSize(MAX_IMAGES)}.`)
      return
    }
    const body = new FormData()
    body.set('answers', JSON.stringify(answers))
    for (const f of cover) body.append('cover', f)
    for (const f of gallery) body.append('gallery', f)
    setSaving(true)
    setError(null)
    try {
      const res = await change(`/api/projects/${repo}/init`, { method: 'POST', body })
      if (!res.ok) throw new Error(await uploadError(res))
      const url = await readSteps(res, setStep)
      // Straight into the list: GitHub can take a moment to report a new pull request.
      queryClient.setQueryData<{ nameWithOwner: string }[]>(['repos'], (repos) =>
        repos?.map((r) => (r.nameWithOwner === repo ? { ...r, initPr: url } : r)),
      )
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
      setStep(null)
    }
  }

  const field = ({ name, label, placeholder, type }: Option, props?: React.ComponentProps<typeof Input>) => (
    <div key={name} className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`init-${name}`}>{label}</Label>
      <Input id={`init-${name}`} name={name} type={type} placeholder={placeholder} autoComplete="off" {...props} />
    </div>
  )
  const select = 'h-8 min-w-0 field-select text-sm'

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
        <form
          onSubmit={submit}
          // A file dropped beside the areas would make the browser open it and lose the form.
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
          className="flex min-w-0 flex-col gap-4"
        >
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
            <div className="mt-3 flex flex-col gap-4">
              <ImageField label="Cover image" files={cover} setFiles={setCover} />
              <ImageField label="Gallery images" files={gallery} setFiles={setGallery} multiple />
              {OPTIONS.map((o) => field(o))}
            </div>
          </details>
          <p className="text-xs text-muted-foreground">Separate several values with commas.</p>
          {!isPrivate && (
            <div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="portfolio" defaultChecked className="size-4 accent-primary" />
                Show in the portfolio
              </label>
              <p className="mt-0.5 pl-6 text-xs text-muted-foreground">
                {portfolioKeys === false
                  ? "It waits for the portfolio's next update, because the server has no portfolio keys."
                  : 'It shows up there by itself once the pull request is merged.'}
              </p>
            </div>
          )}
          {error && (
            <div role="alert">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          {saving && (
            <div role="status" className="flex flex-col gap-1.5 text-xs text-muted-foreground">
              <p className="flex justify-between gap-3">
                <span>{step?.text ?? 'Sending'}…</span>
                {step && (
                  <span className="tabular-nums">
                    {step.step} of {step.of}
                  </span>
                )}
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-input">
                <div
                  className="h-full rounded-full bg-brand transition-[width]"
                  style={{ width: `${step ? (step.step / (step.of + 1)) * 100 : 4}%` }}
                />
              </div>
              {step && <p>It goes on if you leave this page.</p>}
            </div>
          )}
          <Button type="submit" disabled={saving} className="self-end">
            {saving ? 'Working…' : 'Open pull request'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type Step = { step: number; of: number; text: string }

/** Follows `init_repo` in crates/server: a line of JSON per step, then the pull request's URL or an error. */
async function readSteps(res: Response, onStep: (step: Step) => void): Promise<string> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
    if (done) break
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      const message: Step | { url: string } | { error: string } = JSON.parse(line)
      if ('url' in message) return message.url
      if ('error' in message) throw new Error(message.error)
      onStep(message)
    }
  }
  throw new Error('The connection was lost. Refresh in a minute: the pull request may still open.')
}

// Match MAX_IMAGES in crates/server and activity::image_mime in crates/core.
const MAX_IMAGES = 50_000_000
const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i

/** A drop area for images with their thumbnails. Without `multiple`, a new one replaces the old. */
function ImageField({
  label,
  files,
  setFiles,
  multiple,
}: {
  label: string
  files: File[]
  setFiles: (files: File[]) => void
  multiple?: boolean
}) {
  const [refused, setRefused] = useState<string[]>([])
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <DropZone
        multiple={multiple}
        accept=".png,.jpg,.jpeg,.webp,.gif,.avif,.svg"
        onFiles={(added) => {
          const images = added.filter((f) => IMAGE.test(f.name))
          setRefused(added.filter((f) => !images.includes(f)).map((f) => f.name))
          if (images.length) setFiles(multiple ? mergeFiles(files, images) : images.slice(0, 1))
        }}
      >
        {multiple ? 'Drop images here or click to choose' : 'Drop an image here or click to choose'}
      </DropZone>
      {refused.length > 0 && (
        <p role="alert" className="text-xs break-all text-destructive">
          Not added: {refused.join(', ')}. Use PNG, JPG, WebP, GIF, AVIF or SVG.
        </p>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1">
          {files.map((f) => (
            // The key changes with the content, so a replaced image gets a new thumbnail.
            <Thumbnail
              key={`${f.name} ${f.size} ${f.lastModified}`}
              file={f}
              onRemove={() => setFiles(files.filter((o) => o !== f))}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function Thumbnail({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url] = useState(() => URL.createObjectURL(file))
  return (
    <li className="relative" title={file.name}>
      <img
        src={url}
        alt={file.name}
        onLoad={() => URL.revokeObjectURL(url)}
        className="size-16 rounded-md bg-muted object-cover ring-1 ring-border"
      />
      <Button
        type="button"
        size="icon-xs"
        variant="secondary"
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 rounded-full"
      >
        <XIcon />
      </Button>
    </li>
  )
}
