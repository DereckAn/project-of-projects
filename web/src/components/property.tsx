import { LabelBadge } from '@/components/issue-row'
import { PersonAvatar } from '@/components/person-avatar'
import { dueDate } from '@/lib/calendar'

/** A name and value in a properties panel's `<dl>`; says "None" when there's no value. */
export function Property({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1.5 text-xs text-muted-foreground">{name}</dt>
      <dd>{children || <span className="text-muted-foreground">None</span>}</dd>
    </div>
  )
}

/** The panel beside an issue or pull request; it stays in view on wide windows. */
export function PropertiesPanel({
  number,
  footer,
  children,
}: {
  number: number
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <aside aria-label="Properties" className="order-first rounded-2xl border bg-panel p-1 lg:sticky lg:top-17 lg:order-none">
      <header className="flex items-center justify-between px-3 pt-1.5 pb-2">
        <h2 className="text-sm font-semibold">Properties</h2>
        <span className="font-mono text-xs text-muted-foreground">#{number}</span>
      </header>
      <div className="rounded-[14px] bg-card p-3 text-sm">
        <dl className="flex flex-col gap-1">{children}</dl>
        {footer && (
          <p className="mt-2 flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
            {footer}
          </p>
        )}
      </div>
    </aside>
  )
}

/** One line of a [`PropertiesPanel`]; says "None" when there's no value. */
export function PropertyRow({ name, children }: { name: string; children: React.ReactNode }) {
  const empty = !children || (Array.isArray(children) && children.length === 0)
  return (
    <div className="flex min-h-9 gap-2 py-2">
      <dt className="w-19 shrink-0 text-xs leading-5 text-muted-foreground">{name}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {empty ? <span className="text-subtle">None</span> : children}
      </dd>
    </div>
  )
}

export type Milestone = { number: number; title: string; url: string; dueOn: string | null }

/** Assignees, labels and milestone, which issues and pull requests both have. */
export function PlanningRows({
  of: { assignees, labels, milestone },
}: {
  of: {
    assignees: { login: string; avatarUrl: string }[]
    labels: { name: string; color: string }[]
    milestone: Milestone | null
  }
}) {
  return (
    <>
      <PropertyRow name="Assignees">
        {assignees.map((a) => (
          <span key={a.login} className="flex items-center gap-1.5">
            <PersonAvatar login={a.login} avatarUrl={a.avatarUrl} className="size-[18px]!" /> {a.login}
          </span>
        ))}
      </PropertyRow>
      <PropertyRow name="Labels">
        {labels.map((l) => (
          <LabelBadge key={l.name} label={l} />
        ))}
      </PropertyRow>
      <PropertyRow name="Milestone">
        {milestone && (
          <a href={milestone.url} target="_blank" rel="noreferrer" className="hover:underline">
            {milestone.title}
            {milestone.dueOn && (
              <span className="block text-xs text-muted-foreground">due {dueDate(milestone.dueOn)}</span>
            )}
          </a>
        )}
      </PropertyRow>
    </>
  )
}
