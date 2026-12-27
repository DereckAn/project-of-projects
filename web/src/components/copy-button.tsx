import { CheckIcon, CopyIcon } from '@phosphor-icons/react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'

/** Copies `text` and says so for a moment. Without `children` it's just the icon. */
export function CopyButton({
  text,
  label,
  children,
}: {
  text: string
  /** For screen readers, e.g. "Copy install command". */
  label: string
  children?: React.ReactNode
}) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      title={text}
      aria-label={copied ? 'Copied' : label}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {children && (copied ? 'Copied' : children)}
    </Button>
  )
}
