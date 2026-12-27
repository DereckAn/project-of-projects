import { UploadSimpleIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { cn } from '@/lib/utils'

/** Takes files by drag and drop, click or keyboard. */
export function DropZone({
  onFiles,
  multiple,
  accept,
  children,
}: {
  onFiles: (files: File[]) => void
  multiple?: boolean
  /** Only filters the file picker; dropped files can be anything. */
  accept?: string
  children: React.ReactNode
}) {
  const [dragging, setDragging] = useState(false)
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        onFiles([...e.dataTransfer.files])
      }}
      className={cn(
        'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground hover:bg-muted/40 has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
        dragging && 'border-primary bg-muted/60 text-foreground',
      )}
    >
      <UploadSimpleIcon className="size-5" />
      {children}
      <input
        type="file"
        multiple={multiple}
        accept={accept}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) onFiles([...e.target.files])
          // So choosing a removed file again still fires a change.
          e.target.value = ''
        }}
      />
    </label>
  )
}
