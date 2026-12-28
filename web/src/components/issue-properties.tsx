import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CaretDownIcon } from '@phosphor-icons/react'
import { useRef, useState } from 'react'

import { getJson, send, useOwner } from '@/api'
import { Notice, ProjectChip } from '@/components/app-shell'
import { LabelBadge } from '@/components/issue-row'
import { type IssueLink, LinkedIssue } from '@/components/linked-issue'
import { PersonAvatar } from '@/components/person-avatar'
import { type Milestone, PropertiesPanel, PropertyRow } from '@/components/property'
import { type Status, StatusIcon } from '@/components/status-icon'
import { Menu, MenuCheckboxItem, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu'
import { dueDate, formatDate, formatDateTime } from '@/lib/calendar'
import { closedAs } from '@/lib/issue'
import { repoName } from '@/lib/project'

type Person = { login: string; avatarUrl: string }
type Label = { name: string; color: string }

// Matches issues::Options in crates/core.
type Options = { labels: Label[]; people: Person[]; milestones: Milestone[] }

type Issue = {
  number: number
  author: string | null
  authorAvatar: string | null
  createdAt: string
  status: Status
  state: 'OPEN' | 'CLOSED'
  stateReason: string | null
  assignees: Person[]
  labels: Label[]
  milestone: Milestone | null
  parent: IssueLink | null
}

const STATUSES: Status[] = ['todo', 'in-progress', 'done']
const NO_MILESTONE = 'none'

/** `list` with `item` added or taken out, by its key. */
function toggled<T>(list: T[], item: T, on: boolean, key: (item: T) => string): T[] {
  const rest = list.filter((i) => key(i) !== key(item))
  return on ? [...rest, item] : rest
}

/** An issue's properties. Each change shows right away, and goes back if GitHub refuses it. */
export function IssueProperties({ repo, issue: i }: { repo: string; issue: Issue }) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState(false)
  const pending = useRef(0)
  const key = ['issue', repo, i.number]
  const url = `/api/projects/${repo}/issues/${i.number}`
  // Loaded when the first menu opens.
  const options = useQuery({
    queryKey: ['issue-options', repo],
    queryFn: () => getJson<Options>(`/api/projects/${repo}/issue-options`),
    enabled: opened,
  })

  const edit = (to: (old: Issue) => Partial<Issue>) =>
    queryClient.setQueryData<Issue>(key, (old) => old && { ...old, ...to(old) })

  async function change(write: () => Promise<void>, apply: (old: Issue) => Partial<Issue>, undo: typeof apply) {
    setError(null)
    pending.current++
    // So a refetch that started before can't undo it.
    await queryClient.cancelQueries({ queryKey: key })
    edit(apply)
    try {
      await write()
    } catch (e) {
      edit(undo)
      setError((e as Error).message)
    }
    // With changes still on their way, GitHub's answer would hide them for a moment.
    if (--pending.current === 0) await queryClient.invalidateQueries({ queryKey: key })
  }

  const setStatus = (status: Status) => {
    const { status: before, state, stateReason } = i
    if (status === before) return
    change(
      () => send(`${url}/status`, 'PUT', { status }),
      () => ({ status, state: status === 'done' ? 'CLOSED' : 'OPEN', stateReason: null }),
      () => ({ status: before, state, stateReason }),
    )
  }
  const setMilestone = (milestone: Milestone | null) => {
    const before = i.milestone
    if (milestone?.number === before?.number) return
    change(
      () => send(url, 'PATCH', { milestone: milestone?.number ?? null }),
      () => ({ milestone }),
      () => ({ milestone: before }),
    )
  }
  const setAssignee = (person: Person, on: boolean) => {
    const to = (on: boolean) => (old: Issue) => ({ assignees: toggled(old.assignees, person, on, (p) => p.login) })
    change(() => send(url, 'PATCH', { [on ? 'add-assignee' : 'remove-assignee']: person.login }), to(on), to(!on))
  }
  const setLabel = (label: Label, on: boolean) => {
    const to = (on: boolean) => (old: Issue) => ({ labels: toggled(old.labels, label, on, (l) => l.name) })
    change(() => send(url, 'PATCH', { [on ? 'add-label' : 'remove-label']: label.name }), to(on), to(!on))
  }

  /** What the issue has stays in the menu, also when it isn't an option anymore, e.g. a closed milestone. */
  const withCurrent = <T,>(list: T[], current: T[], key: (item: T) => string) => [
    ...list,
    ...current.filter((c) => !list.some((o) => key(o) === key(c))),
  ]
  const milestones = withCurrent(options.data?.milestones ?? [], i.milestone ? [i.milestone] : [], (m) => `${m.number}`)
  const loading = options.isError ? (
    <Notice tone="error">{options.error.message}</Notice>
  ) : options.isPending ? (
    <Notice>Loading…</Notice>
  ) : null

  return (
    <PropertiesPanel
      number={i.number}
      footer={
        <>
          <span className="flex min-w-0 items-center gap-2">
            <PersonAvatar login={i.author} avatarUrl={i.authorAvatar} className="size-[18px]!" />
            <span className="truncate">{i.author ?? 'unknown'}</span>
          </span>
          <time dateTime={i.createdAt} title={formatDateTime(i.createdAt)} className="shrink-0">
            Created {formatDate(i.createdAt)}
          </time>
        </>
      }
    >
      <EditableRow
        name="Status"
        value={
          <>
            <StatusIcon status={i.status} label />
            {i.state === 'CLOSED' && closedAs(i.stateReason) && (
              <span className="text-muted-foreground">closed{closedAs(i.stateReason)}</span>
            )}
          </>
        }
      >
        <MenuRadioGroup value={i.status} onValueChange={(s) => setStatus(s as Status)}>
          {STATUSES.map((s) => (
            <MenuRadioItem key={s} value={s}>
              <StatusIcon status={s} label />
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </EditableRow>
      <EditableRow
        name="Assignees"
        onOpen={() => setOpened(true)}
        value={i.assignees.map((a) => (
          <PersonName key={a.login} person={a} />
        ))}
      >
        {loading ??
          withCurrent(options.data!.people, i.assignees, (p) => p.login).map((p) => (
            <MenuCheckboxItem
              key={p.login}
              value={p.login}
              checked={i.assignees.some((a) => a.login === p.login)}
              onCheckedChange={(on) => setAssignee(p, on)}
            >
              <PersonName person={p} />
            </MenuCheckboxItem>
          ))}
      </EditableRow>
      <EditableRow
        name="Labels"
        onOpen={() => setOpened(true)}
        value={i.labels.map((l) => (
          <LabelBadge key={l.name} label={l} />
        ))}
      >
        {loading ??
          (withCurrent(options.data!.labels, i.labels, (l) => l.name).map((l) => (
            <MenuCheckboxItem
              key={l.name}
              value={l.name}
              checked={i.labels.some((has) => has.name === l.name)}
              onCheckedChange={(on) => setLabel(l, on)}
            >
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `#${l.color}` }} />
              <span className="min-w-0 break-words">{l.name}</span>
            </MenuCheckboxItem>
          )))}
      </EditableRow>
      <EditableRow
        name="Milestone"
        onOpen={() => setOpened(true)}
        value={i.milestone && <MilestoneName milestone={i.milestone} />}
      >
        {loading ?? (
          <MenuRadioGroup
            value={`${i.milestone?.number ?? NO_MILESTONE}`}
            onValueChange={(v) => setMilestone(milestones.find((m) => `${m.number}` === v) ?? null)}
          >
            <MenuRadioItem value={NO_MILESTONE}>No milestone</MenuRadioItem>
            {milestones.map((m) => (
              <MenuRadioItem key={m.number} value={`${m.number}`}>
                <MilestoneName milestone={m} />
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        )}
      </EditableRow>
      <PropertyRow name="Project">
        <a href={`/projects/${repo}`} className="flex min-w-0 items-center gap-1.5 px-3 hover:underline">
          <ProjectChip repo={repo} className="size-4 rounded-[5px] text-[6.5px]" />
          <span className="truncate">{repoName(repo)}</span>
        </a>
      </PropertyRow>
      {i.parent && (
        <PropertyRow name="Parent">
          <span className="px-3">
            <LinkedIssue link={i.parent} />
          </span>
        </PropertyRow>
      )}
      {error && (
        <div role="alert" className="pt-1">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </PropertiesPanel>
  )
}

function PersonName({ person: p }: { person: Person }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <PersonAvatar login={p.login} avatarUrl={p.avatarUrl} className="size-[18px]!" />
      <span className="truncate">{p.login}</span>
    </span>
  )
}

function MilestoneName({ milestone: m }: { milestone: Milestone }) {
  return (
    <span className="min-w-0 break-words">
      {m.title}
      {m.dueOn && <span className="block text-xs text-muted-foreground">due {dueDate(m.dueOn)}</span>}
    </span>
  )
}

/** A property whose value opens a menu for the owner; `children` are the menu's items. */
function EditableRow({
  name,
  value,
  onOpen,
  children,
}: {
  name: string
  value: React.ReactNode
  onOpen?: () => void
  children: React.ReactNode
}) {
  const empty = !value || (Array.isArray(value) && value.length === 0)
  const shown = empty ? <span className="text-subtle">None</span> : value
  if (!useOwner()) {
    return (
      <PropertyRow name={name}>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5 px-3">{shown}</span>
      </PropertyRow>
    )
  }
  return (
    <div className="flex gap-2 py-0.5">
      <dt className="w-19 shrink-0 pt-2 text-xs text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1">
        <Menu onOpenChange={(open) => open && onOpen?.()}>
          <MenuTrigger
            title={`Change ${name.toLowerCase()}`}
            className="flex min-h-8 w-full items-center gap-1.5 rounded-[18px] bg-input/50 px-3 py-1.5 text-left outline-none hover:bg-input focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="sr-only">{name}:</span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {shown}
            </span>
            <CaretDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </MenuTrigger>
          <MenuContent aria-label={name}>{children}</MenuContent>
        </Menu>
      </dd>
    </div>
  )
}
