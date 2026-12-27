import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A few options side by side, one of them chosen, e.g. Month | Week. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly T[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-[14px] bg-muted p-0.5">
      {options.map((o) => (
        <Button
          key={o}
          size="sm"
          variant="ghost"
          className={cn('rounded-[10px] px-[9px] capitalize', o === value && 'bg-card text-foreground hover:bg-card')}
          aria-pressed={o === value}
          onClick={() => onChange(o)}
        >
          {o}
        </Button>
      ))}
    </div>
  )
}
