import { CheckCircleIcon, CircleIcon } from '@phosphor-icons/react'

import { issueHref } from '@/lib/issue'

// Matches issues::IssueLink in crates/core.
export type IssueLink = { repo: string; number: number; title: string; url: string; state: 'OPEN' | 'CLOSED' }

/** Another issue's state, title and number, linking to its page. */
export function LinkedIssue({ link }: { link: IssueLink }) {
  return (
    <a href={issueHref(link.repo, link.number)} className="flex items-start gap-2 hover:underline">
      <span className="mt-0.5">
        {link.state === 'OPEN' ? (
          <CircleIcon className="size-4 shrink-0 text-emerald-400" aria-label="Open" />
        ) : (
          <CheckCircleIcon className="size-4 shrink-0 text-violet-400" aria-label="Closed" />
        )}
      </span>
      <span className="min-w-0">
        {link.title} <span className="text-muted-foreground">#{link.number}</span>
      </span>
    </a>
  )
}
