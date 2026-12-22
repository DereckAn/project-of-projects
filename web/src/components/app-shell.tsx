import { FolderGit2, Lightbulb } from 'lucide-react'
import { cn } from '@/lib/utils'

const NAV = [
  { href: '/', label: 'Projects', icon: FolderGit2, active: (p: string) => !p.startsWith('/ideas') },
  { href: '/ideas', label: 'Ideas', icon: Lightbulb, active: (p: string) => p.startsWith('/ideas') },
]

/** Top bar shared by every page; `actions` sit on its right. */
export function AppShell({
  children,
  actions,
}: {
  children: React.ReactNode
  actions?: React.ReactNode
}) {
  const path = window.location.pathname

  return (
    <div className="min-h-svh">
      <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-6">
          <a href="/" className="text-sm font-semibold tracking-tight">
            project-of-projects
          </a>
          <nav className="flex items-center gap-1">
            {NAV.map(({ href, label, icon: Icon, active }) => (
              <a
                key={href}
                href={href}
                aria-current={active(path) ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                  active(path) && 'bg-muted text-foreground',
                )}
              >
                <Icon className="size-4" />
                {label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  )
}

/** A short message for loading, empty and error states. */
export function Notice({ tone = 'muted', children }: { tone?: 'muted' | 'error'; children: React.ReactNode }) {
  return (
    <p
      className={cn(
        'text-sm whitespace-pre-wrap',
        tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {children}
    </p>
  )
}
