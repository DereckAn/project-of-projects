import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowCounterClockwiseIcon, ImagesIcon, XIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { change, uploadError } from '@/api'
import { Notice } from '@/components/app-shell'
import { ImageField } from '@/components/image-field'
import { PullRow } from '@/components/pull-requests'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { IMAGES_BRANCH, tooBig } from '@/lib/images'
import { pullHref } from '@/lib/issue'
import { repoName } from '@/lib/project'
import { usePulls } from '@/lib/pulls'
import { cn } from '@/lib/utils'

/** `cover` and `gallery` are paths of the image files it has now. */
type Props = { repo: string; cover: string | undefined; gallery: string[] }

/** Opens the form, or shows the pull request with the changes until it's merged. */
export function EditImages(props: Props) {
  const { repo } = props
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState<number | null>(null)
  const pull = usePulls().data?.find((p) => p.repo === repo && p.branch === IMAGES_BRANCH)
  // From here on the pull request speaks for itself, also when it's gone.
  if (pull && opened) setOpened(null)

  if (pull) {
    return (
      <section className="rounded-xl bg-card px-4 py-3 ring-1 ring-border">
        <p className="text-sm text-muted-foreground">These image changes show up once you merge them.</p>
        <ul>
          <PullRow key={pull.sha} pull={pull} inProject />
        </ul>
      </section>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <ImagesIcon /> Edit images
      </Button>
      {/* The list above has only the selected projects, and GitHub can take a moment. */}
      {opened && (
        <a href={pullHref(repo, opened)} className="text-sm text-muted-foreground hover:text-foreground">
          Pull request #{opened} has your last changes
        </a>
      )}
      {open && <EditDialog {...props} onClose={() => setOpen(false)} onOpened={setOpened} />}
    </div>
  )
}

function EditDialog({
  repo,
  cover: oldCover,
  gallery: oldGallery,
  onClose,
  onOpened,
}: Props & { onClose: () => void; onOpened: (number: number) => void }) {
  const queryClient = useQueryClient()
  const [cover, setCover] = useState<File[]>([])
  const [gallery, setGallery] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const save = useMutation({
    mutationFn: async () => {
      const big = tooBig([...cover, ...gallery])
      if (big) throw new Error(big)
      const body = new FormData()
      for (const f of cover) body.append('cover', f)
      for (const f of gallery) body.append('gallery', f)
      for (const path of removed) body.append('remove', path)
      const res = await change(`/api/projects/${repo}/images`, { method: 'POST', body })
      if (!res.ok) throw new Error(await uploadError(res))
      return (await res.json()) as { number: number }
    },
    onSuccess: ({ number }) => {
      onOpened(number)
      onClose()
      return queryClient.invalidateQueries()
    },
  })

  const current = (paths: string[]) =>
    paths.length > 0 && (
      <ul className="flex flex-wrap gap-2 py-1">
        {paths.map((path) => (
          <Current
            key={path}
            repo={repo}
            path={path}
            removed={removed.includes(path)}
            onToggle={() =>
              setRemoved((old) => (old.includes(path) ? old.filter((p) => p !== path) : [...old, path]))
            }
          />
        ))}
      </ul>
    )

  return (
    <Dialog open onOpenChange={(value) => !value && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Images of {repoName(repo)}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Opens a pull request with the changes. Big images are made smaller first.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
          // A file dropped beside the areas would make the browser open it and lose the form.
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
          className="flex min-w-0 flex-col gap-4"
        >
          <ImageField label="Cover image" files={cover} setFiles={setCover}>
            {/* A new one takes its place. */}
            {cover.length === 0 && current(oldCover ? [oldCover] : [])}
          </ImageField>
          <ImageField label="Other images" files={gallery} setFiles={setGallery} multiple>
            {current(oldGallery)}
          </ImageField>
          {save.isError && (
            <div role="alert">
              <Notice tone="error">{save.error.message}</Notice>
            </div>
          )}
          <Button
            type="submit"
            disabled={save.isPending || cover.length + gallery.length + removed.length === 0}
            className="self-end"
          >
            {save.isPending ? 'Working…' : 'Open pull request'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** An image it has now, to remove or keep. */
function Current({
  repo,
  path,
  removed,
  onToggle,
}: {
  repo: string
  path: string
  removed: boolean
  onToggle: () => void
}) {
  const name = path.split('/').pop()
  return (
    <li className="relative" title={removed ? `${name} will be removed` : name}>
      <img
        src={`/api/img/${repo}/${path}`}
        alt={name}
        className={cn('size-16 rounded-md bg-muted object-cover ring-1 ring-border', removed && 'opacity-25 grayscale')}
      />
      <Button
        type="button"
        size="icon-xs"
        variant="secondary"
        aria-label={`${removed ? 'Keep' : 'Remove'} ${name}`}
        onClick={onToggle}
        className="absolute -top-1.5 -right-1.5 rounded-full"
      >
        {removed ? <ArrowCounterClockwiseIcon /> : <XIcon />}
      </Button>
    </li>
  )
}
