import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A titled card of the Dashboard's grid, with an optional link or control on the right. */
export function DashboardCard({
  title,
  description,
  action,
  className,
  children,
}: {
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <section aria-label={title} className={cn('flex min-w-0 flex-col rounded-2xl bg-card p-5 ring-1 ring-border', className)}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[14px] leading-[22px] font-semibold tracking-tight">{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

/** A card's link to its full page. */
export function CardLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className={buttonVariants({ variant: 'ghost' })}>
      {children}
    </a>
  )
}
