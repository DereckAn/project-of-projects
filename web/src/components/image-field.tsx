import { XIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { DropZone } from '@/components/drop-zone'
import { Button } from '@/components/ui/button'
import { IMAGE, shrink } from '@/lib/images'
import { mergeFiles } from '@/lib/utils'

/** A drop area for images with their thumbnails. Without `multiple`, a new one replaces the old. */
export function ImageField({
  label,
  files,
  setFiles,
  multiple,
  children,
}: {
  label: string
  files: File[]
  setFiles: React.Dispatch<React.SetStateAction<File[]>>
  multiple?: boolean
  /** The images it already has. */
  children?: React.ReactNode
}) {
  const [refused, setRefused] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      <DropZone
        multiple={multiple}
        accept=".png,.jpg,.jpeg,.webp,.gif,.avif,.svg"
        onFiles={async (added) => {
          const images = added.filter((f) => IMAGE.test(f.name))
          setRefused(added.filter((f) => !images.includes(f)).map((f) => f.name))
          if (!images.length) return
          setReading(true)
          const ready = await Promise.all((multiple ? images : images.slice(0, 1)).map(shrink))
          setReading(false)
          setFiles((files) => (multiple ? mergeFiles(files, ready) : ready))
        }}
      >
        {reading ? 'Reading…' : multiple ? 'Drop images here or click to choose' : 'Drop an image here or click to choose'}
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
