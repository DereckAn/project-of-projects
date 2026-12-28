import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircleIcon, SignOutIcon } from '@phosphor-icons/react'
import { useId } from 'react'

import { AppShell, Notice, PageHeader, RefreshButton } from '@/components/app-shell'
import { CopyButton } from '@/components/copy-button'
import { PersonAvatar } from '@/components/person-avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/calendar'
import { PAGES } from '@/lib/pages'
import { changeSettings, type Settings, systemReducesMotion, useSettings } from '@/lib/settings'

import { getJson, send, useMe, useSession } from './api'

/** /settings: how the dashboard looks and behaves in this browser, and its connection to GitHub. */
export default function SettingsPage() {
  const settings = useSettings()
  const system = systemReducesMotion()

  return (
    <AppShell title="Settings" actions={<RefreshButton />}>
      <div className="mx-auto max-w-[1044px]">
        <PageHeader title="Settings" description="How the dashboard looks and behaves, and what it's connected to." />
        <div className="flex flex-col gap-4">
          <Section title="Appearance" description="Applies at once, in this browser.">
            <SwitchRow
              label="Compact rows"
              help="Tighter tables and lists to fit more on screen."
              checked={settings.compact}
              onChange={(compact) => changeSettings({ compact })}
            />
            <SwitchRow
              label="Reduce motion"
              help={system ? 'Your system already asks for less motion.' : 'Turn off transitions and animated charts.'}
              checked={settings.reduceMotion || system}
              disabled={system}
              onChange={(reduceMotion) => changeSettings({ reduceMotion })}
            />
          </Section>
          <Section title="Behavior" description="Defaults for how the dashboard opens and shows dates.">
            <SelectRow
              label="Start page"
              help="What opens at the dashboard's address."
              value={settings.startPage}
              options={PAGES.map((p) => [p.href, p.label])}
              onChange={(startPage) => changeSettings({ startPage })}
            />
            <SelectRow
              label="Week starts on"
              value={String(settings.weekStart)}
              options={[
                ['1', 'Monday'],
                ['0', 'Sunday'],
                ['6', 'Saturday'],
              ]}
              onChange={(day) => changeSettings({ weekStart: Number(day) })}
            />
            <SelectRow
              label="Date format"
              value={settings.dateFormat}
              options={(['mdy', 'dmy', 'iso'] as const).map((f) => [f, formatDate(new Date(), f)])}
              onChange={(f) => changeSettings({ dateFormat: f as Settings['dateFormat'] })}
            />
          </Section>
          <Connection />
        </div>
      </div>
    </AppShell>
  )
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-2xl border bg-card px-5 pb-5 text-sm">
      <header className="pt-5 pb-1">
        <h2 className="text-[14px] leading-[22px] font-semibold tracking-tight">{title}</h2>
        <p className="text-xs text-muted-foreground">{description}</p>
      </header>
      <div className="divide-y *:py-3.5 *:last:pb-0">{children}</div>
    </section>
  )
}

function SwitchRow({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string
  help: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="block font-medium">
          {label}
        </label>
        <p id={`${id}-help`} className="mt-0.5 text-xs text-muted-foreground">
          {help}
        </p>
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-describedby={`${id}-help`}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="relative mt-0.5 h-5 w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-[#3b3b42] transition-colors outline-none before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-foreground before:shadow-sm before:transition-transform checked:bg-foreground checked:before:translate-x-3 checked:before:bg-background focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50"
      />
    </div>
  )
}

/** A name on the left and its value on the right, or below it on a phone. */
function Row({ label, help, id, children }: { label: string; help?: string; id?: string; children: React.ReactNode }) {
  const Label = id ? 'label' : 'h3'
  return (
    <div className="grid gap-x-6 gap-y-2 md:grid-cols-[15rem_minmax(0,1fr)]">
      <div>
        <Label htmlFor={id} className="block font-medium">
          {label}
        </Label>
        {help && <p className="mt-0.5 text-xs text-muted-foreground">{help}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function SelectRow({
  label,
  help,
  value,
  options,
  onChange,
}: {
  label: string
  help?: string
  value: string
  options: [value: string, label: string][]
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <Row label={label} help={help} id={id}>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full field-select pl-3! outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:w-80"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Row>
  )
}

// Matches what `connection` in crates/server sends.
type ConnectionInfo = {
  /** Null when they can't be read; `error` says why, unless the token just doesn't list them. */
  missingScopes: { scope: string; why: string }[] | null
  error: string | null
  signIn: boolean
  tokenFromEnv: boolean
  modrinthToken: boolean
  /** The path of projects.toml, or the GitHub repo it's in. */
  store: string
  cloneDir: string | null
}

function Connection() {
  const me = useMe()
  const session = useSession()
  const signOut = useMutation({
    mutationFn: () => send('/api/auth/sign-out', 'POST'),
    onSuccess: () => window.location.assign('/sign-in'),
  })
  const connection = useQuery({
    queryKey: ['connection'],
    queryFn: () => getJson<ConnectionInfo>('/api/connection'),
  })
  const c = connection.data

  return (
    <Section title="Connection" description="Read-only. It comes from gh and from the server's environment variables.">
      <Row label="GitHub user" help="The account gh is logged in to.">
        {me.isPending && <Skeleton className="h-5 w-40" />}
        {me.isError && <Notice tone="error">{me.error.message}</Notice>}
        {me.data && (
          <a
            href={`https://github.com/${me.data.login}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 hover:underline"
          >
            <PersonAvatar login={me.data.login} avatarUrl={me.data.avatarUrl} />@{me.data.login}
          </a>
        )}
        {session.data?.signIn && (
          <div className="mt-2">
            <Button variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
              <SignOutIcon /> Sign out
            </Button>
            {signOut.isError && <Notice tone="error">{signOut.error.message}</Notice>}
          </div>
        )}
      </Row>
      {connection.isPending && <Skeleton className="mt-3.5 h-40" />}
      {connection.isError && (
        <div>
          <Notice tone="error">{connection.error.message}</Notice>
        </div>
      )}
      {c && (
        <>
          <Row label="GitHub permissions" help="What gh may do with your account.">
            <Permissions connection={c} />
          </Row>
          <Row label="Modrinth token" help="Only to publish mod versions there.">
            {c.modrinthToken ? (
              <Good>Set</Good>
            ) : (
              <p className="text-muted-foreground">
                Not set. Start the server with <Code>MODRINTH_TOKEN</Code> to add it.
              </p>
            )}
          </Row>
          <Row label="Selected projects" help="Where the list is kept. POP_DATA_DIR or POP_STORE_REPO changes it.">
            <Code>{c.store}</Code>
          </Row>
          <Row label="Clone folder" help="Used while initializing a repo. POP_CLONE_DIR changes it.">
            {c.cloneDir ? <Code>{c.cloneDir}</Code> : <p className="text-muted-foreground">Not set</p>}
          </Row>
        </>
      )}
    </Section>
  )
}

function Permissions({ connection: c }: { connection: ConnectionInfo }) {
  if (c.error) return <Notice tone="error">{c.error}</Notice>
  if (!c.missingScopes) {
    return <p className="text-muted-foreground">This token doesn't list its permissions, so they can't be checked here.</p>
  }
  if (c.missingScopes.length === 0) return <Good>Nothing missing</Good>
  if (c.signIn) {
    const names = c.missingScopes.map((m) => m.scope).join(', ')
    return <p className="text-muted-foreground">Missing {names}. Sign out and in again to add them.</p>
  }
  const command = `gh auth refresh -s ${c.missingScopes.map((m) => m.scope).join(',')}`
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1">
        {c.missingScopes.map((m) => (
          <li key={m.scope}>
            <span className="text-amber-300">Missing</span> <Code>{m.scope}</Code>{' '}
            <span className="text-muted-foreground">to {m.why}</span>
          </li>
        ))}
      </ul>
      <div className="flex max-w-md items-center gap-1 rounded-[14px] bg-muted py-0.5 pr-0.5 pl-3">
        <code className="min-w-0 flex-1 font-mono text-xs break-words">{command}</code>
        <CopyButton text={command} label="Copy the command" />
      </div>
      <p className="text-xs text-muted-foreground">
        {c.tokenFromEnv
          ? 'Run it where your gh login is, then restart the dashboard with the new token in GH_TOKEN.'
          : 'Run it in a terminal, then click Refresh.'}
      </p>
    </div>
  )
}

function Good({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5">
      <CheckCircleIcon weight="fill" className="size-4 text-emerald-400" /> {children}
    </p>
  )
}

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="font-mono text-xs break-all">{children}</code>
)
