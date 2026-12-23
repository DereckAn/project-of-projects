import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { Notice } from '@/components/app-shell'
import { Markdown } from '@/components/markdown'
import { PersonAvatar } from '@/components/person-avatar'
import { Property } from '@/components/property'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { dayKey, dueDate, dueKey } from '@/lib/calendar'
import { prepareReadme } from '@/lib/readme'
import { cn } from '@/lib/utils'

import { getJson, useNow } from './api'

// Matches project::ProjectOverview in crates/core.
type Overview = {
  readmeHtml: string | null
  milestones: Milestone[]
  contributors: { login: string; avatarUrl: string; contributions: number }[]
  topics: string[]
  languages: { name: string; color: string | null; percent: number }[]
  stars: number
  license: string | null
  createdAt: string
  pushedAt: string | null
  openIssues: number
  closedIssues: number
}

type Milestone = {
  title: string
  description: string | null
  url: string
  state: 'OPEN' | 'CLOSED'
  dueOn: string | null
  openIssues: number
  closedIssues: number
}

const date = (iso: string) => new Date(iso).toLocaleDateString()

const CARD = 'rounded-lg bg-card p-5 ring-1 ring-foreground/10'

/** The project page's Overview tab: progress, milestones, README and repo properties. */
export function ProjectOverview({ repo }: { repo: string }) {
  const overview = useQuery({
    queryKey: ['project-overview', repo],
    queryFn: () => getJson<Overview>(`/api/projects/${repo}/overview`),
  })
  const html = overview.data?.readmeHtml
  const readme = useMemo(() => html && prepareReadme(html, repo), [html, repo])

  if (overview.isPending) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-24 rounded-lg" />
        <Skeleton className="h-64 rounded-lg" />
      </div>
    )
  }
  if (overview.isError) return <Notice tone="error">{overview.error.message}</Notice>
  const o = overview.data

  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <section className={CARD}>
          <h2 className="mb-3 text-sm font-medium">Progress</h2>
          <Bar closed={o.closedIssues} open={o.openIssues} />
          {o.milestones.length > 0 && (
            <>
              <h3 className="mt-6 mb-3 text-sm font-medium">Milestones</h3>
              <ul className="flex flex-col gap-4">
                {o.milestones.map((m) => (
                  <li key={m.url}>
                    <MilestoneItem m={m} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section aria-label="README" className={CARD}>
          {readme ? <Markdown html={readme} /> : <Notice>This repo has no README.</Notice>}
        </section>
      </div>
      <aside aria-label="Properties" className={CARD}>
        <Properties o={o} />
      </aside>
    </div>
  )
}

/** Closed issues out of all, as a bar with the numbers below. */
function Bar({ closed, open }: { closed: number; open: number }) {
  const total = closed + open
  const percent = total === 0 ? 0 : Math.round((closed / total) * 100)
  return (
    <>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full', percent === 100 ? 'bg-emerald-400' : 'bg-sky-400')}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
        {total === 0 ? 'No issues yet' : `${percent}% · ${closed} of ${total} issues closed`}
      </p>
    </>
  )
}

function MilestoneItem({ m }: { m: Milestone }) {
  const now = useNow(60_000)
  const late = m.state === 'OPEN' && m.openIssues > 0 && m.dueOn && dueKey(m.dueOn) < dayKey(new Date(now))
  return (
    <>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <a href={m.url} target="_blank" rel="noreferrer" className="hover:underline">
          {m.title}
        </a>
        <span className={cn('text-xs text-muted-foreground', late && 'text-red-400')}>
          {m.state === 'CLOSED' ? 'closed' : m.dueOn && `${late ? 'was due' : 'due'} ${dueDate(m.dueOn)}`}
        </span>
      </div>
      {m.description && <p className="mb-1.5 text-xs text-muted-foreground">{m.description}</p>}
      <Bar closed={m.closedIssues} open={m.openIssues} />
    </>
  )
}

function Properties({ o }: { o: Overview }) {
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-1">
      <Property name="Languages">
        {o.languages.length > 0 && (
          <ul className="flex flex-col gap-1">
            {o.languages.map((l) => (
              <li key={l.name} className="flex items-center gap-2">
                <span
                  className="size-2 shrink-0 rounded-full bg-muted-foreground"
                  style={{ backgroundColor: l.color ?? undefined }}
                />
                <span className="min-w-0 truncate">{l.name}</span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">{l.percent}%</span>
              </li>
            ))}
          </ul>
        )}
      </Property>
      <Property name="Contributors">
        {o.contributors.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {o.contributors.map((c) => (
              <li key={c.login} title={`${c.login}: ${c.contributions} commits`}>
                <a href={`https://github.com/${encodeURIComponent(c.login)}`} target="_blank" rel="noreferrer">
                  <PersonAvatar login={c.login} avatarUrl={c.avatarUrl} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Property>
      <Property name="Topics">
        {o.topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {o.topics.map((t) => (
              <Badge key={t} variant="secondary" className="font-normal">
                {t}
              </Badge>
            ))}
          </div>
        )}
      </Property>
      <Property name="License">{o.license}</Property>
      <Property name="Stars">{String(o.stars)}</Property>
      <Property name="Created">{date(o.createdAt)}</Property>
      <Property name="Last push">{o.pushedAt && date(o.pushedAt)}</Property>
    </dl>
  )
}
