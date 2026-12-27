import { ProjectChip } from '@/components/app-shell'
import { type Entry, entryLink, isDay, KINDS } from '@/lib/entries'
import { repoName } from '@/lib/project'
import { cn } from '@/lib/utils'

/** A day's calendar entries under a heading per kind. */
export function EntryList({ entries }: { entries: Entry[] }) {
  return KINDS.map(({ kind, label, icon: Icon, text }) => {
    const list = entries.filter((e) => e.kind === kind)
    if (list.length === 0) return null
    return (
      <section key={kind}>
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-subtle">
          <Icon className={cn('size-3.5', text)} /> {label}
          <span className="tabular-nums">{list.length}</span>
        </h3>
        <ul className="flex flex-col gap-3">
          {list.map((e) => (
            <li key={e.url} className="flex gap-2.5 text-sm">
              <ProjectChip repo={e.repo} className="h-5 w-8 text-[9px]" />
              <div className="min-w-0">
                <a {...entryLink(e)} className="break-words hover:underline">
                  {e.title}
                </a>
                <p className="text-xs text-muted-foreground">
                  {repoName(e.repo)}
                  {e.number !== null && ` #${e.number}`}
                  {!isDay(e) && ` · ${new Date(e.at).toLocaleTimeString(undefined, { timeStyle: 'short' })}`}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    )
  })
}
