import { CircleDot } from 'lucide-react'

import { ProjectChip } from '@/components/app-shell'
import { PeopleAvatars, PersonAvatar } from '@/components/person-avatar'
import { Badge } from '@/components/ui/badge'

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

/** One open issue as a list item. `repo` adds the project's chip, for lists that mix projects. */
export function IssueRow({ issue: i, repo }: { issue: Issue; repo?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
      {repo && (
        <a href={`/projects/${repo}`} title={repo}>
          <ProjectChip repo={repo} />
        </a>
      )}
      <span className="flex min-w-0 flex-[1_1_12rem] flex-wrap items-center gap-1.5">
        <CircleDot className="size-4 shrink-0 text-emerald-400" />
        <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">#{i.number}</span>
        <a href={i.url} target="_blank" rel="noreferrer" className="hover:underline">
          {i.title}
        </a>
        {i.labels.map((l) => (
          <Badge key={l.name} variant="outline" className="rounded-full font-normal text-muted-foreground">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: `#${l.color}` }} />
            {l.name}
          </Badge>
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
