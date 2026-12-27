import { CheckCircleIcon, CircleHalfIcon, CircleIcon } from '@phosphor-icons/react'

import { cn } from '@/lib/utils'

// Matches board::Status in crates/core.
export type Status = 'todo' | 'in-progress' | 'done'

const STATUS = {
  todo: { label: 'Todo', icon: CircleIcon, className: 'text-muted-foreground' },
  'in-progress': { label: 'In progress', icon: CircleHalfIcon, className: 'text-amber-400' },
  done: { label: 'Done', icon: CheckCircleIcon, className: 'text-emerald-400' },
}

/** An issue's status. With `label`, its name is next to the icon. */
export function StatusIcon({ status, className, label }: { status: Status; className?: string; label?: boolean }) {
  const { label: name, icon: Icon, className: color } = STATUS[status]
  return (
    <>
      <Icon
        weight={status === 'todo' ? 'bold' : 'fill'}
        className={cn('size-3.5 shrink-0', color, className)}
        aria-label={label ? undefined : name}
      />
      {label && name}
    </>
  )
}
