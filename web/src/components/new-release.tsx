import { useQuery } from '@tanstack/react-query'
import { Upload, X } from 'lucide-react'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getJson } from '@/api'
import { repoName } from '@/lib/project'
import { cn, fileSize } from '@/lib/utils'

// Matches modrinth::Target in crates/core.
type ModrinthTarget = {
  title: string
  url: string
  gameVersions: string[]
  loaders: string[]
  hasToken: boolean
}

const list = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

/** The files Modrinth takes, the mod itself first and its sources and docs last. */
function modFiles(files: File[]): File[] {
  const extra = (f: File) => Number(/[-.](sources|dev|javadoc)\.jar$/.test(f.name))
  return files
    .filter((f) => /\.(jar|zip|mrpack|litemod)$/.test(f.name))
    .sort((a, b) => extra(a) - extra(b))
}

/** Publishes a release of `repo` with files. Closing it keeps what was filled in. */
export function NewReleaseDialog({
  repo,
  open,
  setOpen,
  onPublished,
}: {
  repo: string
  open: boolean
  setOpen: (open: boolean) => void
  /** `finished` is false when GitHub has the release but Modrinth refused it. */
  onPublished: (finished: boolean) => void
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
  const [useModrinth, setUseModrinth] = useState(false)
  // Null until edited: then the mod's newest version on Modrinth fills them in.
  const [gameVersions, setGameVersions] = useState<string | null>(null)
  const [loaders, setLoaders] = useState<string | null>(null)
  const [modFile, setModFile] = useState<string | null>(null)
  // GitHub is done and only Modrinth is left.
  const [onGitHub, setOnGitHub] = useState(false)
  const modrinth = useQuery({
    queryKey: ['modrinth', repo],
    queryFn: () => getJson<ModrinthTarget | null>(`/api/projects/${repo}/modrinth`),
    enabled: open,
  })
  const target = modrinth.data
  const candidates = modFiles(files)
  const chosenFile = candidates.find((f) => f.name === modFile) ?? candidates[0]
  const gameVersionsText = gameVersions ?? target?.gameVersions.join(', ') ?? ''
  const loadersText = loaders ?? target?.loaders.join(', ') ?? ''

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
    if (useModrinth) {
      const options = {
        file: chosenFile?.name,
        gameVersions: list(gameVersionsText),
        loaders: list(loadersText.toLowerCase()),
      }
      form.set('modrinth', JSON.stringify(options))
      form.set('modrinthOnly', String(onGitHub))
    }
    for (const f of onGitHub ? [chosenFile] : files) form.append('files', f)
    try {
      const res = await fetch(`/api/projects/${repo}/releases`, { method: 'POST', body: form })
      if (!res.ok) throw new Error(await res.text())
      const { modrinthError } = await res.json()
      onPublished(!modrinthError)
      if (modrinthError) {
        setOnGitHub(true)
        setError(`The release is on GitHub, but Modrinth refused it: ${modrinthError}`)
        setSaving(false)
      }
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      // Giving up on Modrinth: the release exists, so the next one starts empty.
      onOpenChange={(value) => (!value && onGitHub && !saving ? onPublished(true) : setOpen(value))}
    >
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
          {modrinth.isError && <Notice tone="error">{modrinth.error.message}</Notice>}
          {target && !target.hasToken && (
            <Notice>To publish to Modrinth too, set MODRINTH_TOKEN and restart the server.</Notice>
          )}
          {target?.hasToken && (
            <fieldset className="flex min-w-0 flex-col gap-3">
              <Check checked={useModrinth} onChange={setUseModrinth} disabled={onGitHub}>
                Also publish to Modrinth as {target.title}
              </Check>
              {useModrinth && (
                <div className="flex flex-col gap-3 rounded-lg p-3 ring-1 ring-foreground/10">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="modrinth-versions">Game versions</Label>
                    <Input
                      id="modrinth-versions"
                      value={gameVersionsText}
                      onChange={(e) => setGameVersions(e.target.value)}
                      placeholder="1.21, 1.21.1"
                      autoComplete="off"
                      required
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="modrinth-loaders">Loaders</Label>
                    <Input
                      id="modrinth-loaders"
                      value={loadersText}
                      onChange={(e) => setLoaders(e.target.value)}
                      placeholder="fabric, neoforge"
                      autoComplete="off"
                      required
                    />
                  </div>
                  {candidates.length === 0 && <Notice>Add the mod's .jar above.</Notice>}
                  {candidates.length > 1 && (
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="modrinth-file">File to send</Label>
                      <select
                        id="modrinth-file"
                        value={chosenFile.name}
                        onChange={(e) => setModFile(e.target.value)}
                        className="h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
                      >
                        {candidates.map((f) => (
                          <option key={f.name}>{f.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </fieldset>
          )}
          {error && (
            <div role="alert">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          <Button type="submit" disabled={saving || !tag.trim() || (useModrinth && !chosenFile)} className="self-end">
            {saving
              ? files.length
                ? 'Uploading…'
                : 'Saving…'
              : onGitHub
                ? 'Try Modrinth again'
                : draft
                  ? 'Save draft'
                  : 'Publish release'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Check({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-primary"
      />
      {children}
    </label>
  )
}
