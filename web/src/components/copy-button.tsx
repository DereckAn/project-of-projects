import { CheckIcon, CopyIcon, type Icon } from '@phosphor-icons/react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'

/** Copies `text` and says so for a moment. Without `children` it's just the icon. */
export function CopyButton({
  text,
  label,
  icon: Icon = CopyIcon,
  size = 'sm',
  children,
}: {
  text: string
  /** For screen readers, e.g. "Copy install command". */
  label: string
  icon?: Icon
  size?: 'sm' | 'default'
  children?: React.ReactNode
}) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size={size}
      variant="ghost"
      title={text}
      aria-label={copied ? 'Copied' : label}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <CheckIcon /> : <Icon />}
      {children && (copied ? 'Copied' : children)}
    </Button>
  )
}
