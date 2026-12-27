import { CircleIcon } from '@phosphor-icons/react'

import { ProjectChip } from '@/components/app-shell'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { Badge } from '@/components/ui/badge'
import { issueHref, rememberList } from '@/lib/issue'

// Matches activity::Issue in crates/core.
export type Issue = {
  number: number
  title: string
  url: string
  updatedAt: string
  author: string | null
  authorAvatar: string | null
  assignees: { login: string; avatarUrl: string }[]
  labels: { name: string; color: string }[]
}

/** Rows for a `<ul>` of open issues. Opening one remembers the list for previous / next. */
export function IssueRows({ issues, chips }: { issues: (Issue & { repo: string })[]; chips?: boolean }) {
  const remember = () => rememberList(issues.map((i) => issueHref(i.repo, i.number)))
  return issues.map((i) => <IssueRow key={i.url} issue={i} chip={chips} onOpen={remember} />)
}

export function LabelBadge({ label }: { label: { name: string; color: string } }) {
  return (
    <Badge variant="outline" className="rounded-full font-normal text-muted-foreground">
      <span className="size-1.5 rounded-full" style={{ backgroundColor: `#${label.color}` }} />
      {label.name}
    </Badge>
  )
}

/** `chip` shows the project, for lists that mix them. */
function IssueRow({
  issue: i,
  chip,
  onOpen,
}: {
  issue: Issue & { repo: string }
  chip?: boolean
  onOpen: () => void
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
      {chip && (
        <a href={`/projects/${i.repo}`} title={i.repo}>
          <ProjectChip repo={i.repo} />
        </a>
      )}
      <span className="flex min-w-0 flex-[1_1_12rem] flex-wrap items-center gap-1.5">
        <CircleIcon className="size-4 shrink-0 text-emerald-400" />
        <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">#{i.number}</span>
        <a href={issueHref(i.repo, i.number)} onClick={onOpen} className="hover:underline">
          {i.title}
        </a>
        {i.labels.map((l) => (
          <LabelBadge key={l.name} label={l} />
        ))}
      </span>
      <span className="text-xs text-muted-foreground">
        <PersonAvatar login={i.author} avatarUrl={i.authorAvatar} className="mr-1 inline-flex align-middle" />
        {i.author ?? 'unknown'} · updated {new Date(i.updatedAt).toLocaleDateString()}
      </span>
      <PeopleAvatars people={i.assignees} />
    </li>
  )
}
