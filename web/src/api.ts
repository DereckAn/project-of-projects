import { QueryClient, useQuery } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Everything fetched since the tab opened. A page seen before shows it at once and fetches it
 * again in the background. Only in memory, so it's gone when the tab closes or signs out.
 */
export const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })

/** Whether something was changed since the page opened. */
let changed = false

/** To call when another page opens, before it shows. */
export function pageChanged() {
  syncedAt.clear()
  // After a change other pages would show how it was before, so they start over.
  if (changed) queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
  changed = false
}

// When the GitHub data behind each URL was fetched (from the x-synced-at header), for the
// page that is open.
const syncedAt = new Map<string, number>()
const listeners = new Set<() => void>()

function recordSync(url: string, res: Response) {
  const header = res.headers.get('x-synced-at')
  if (!header) return
  syncedAt.set(url, Number(header) * 1000)
  listeners.forEach((l) => l())
}

/** The oldest fetch time of the GitHub data on this page, in ms, or null. */
function oldestSync(): number | null {
  return syncedAt.size ? Math.min(...syncedAt.values()) : null
}

export function useSyncedAt(): number | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    oldestSync,
  )
}

/** Re-renders every `ms` so relative times stay current. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

/** A session that ended: loading the page again shows the sign-in. */
function checkSession(res: Response) {
  if (res.status === 401) window.location.reload()
}

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  checkSession(res)
  if (!res.ok) throw new Error(await res.text())
  recordSync(url, res)
  return res.json()
}

/** Why files weren't accepted. The host of the online dashboard refuses big ones before our server sees them. */
export async function uploadError(res: Response): Promise<string> {
  if (res.status !== 413) return res.text()
  return 'The files are too big to send online, where the limit is about 4 MB together. Use smaller ones, or the dashboard on your computer.'
}

/** `fetch` for whatever changes something, so no page shows how it was before. */
export async function change(url: string, init: RequestInit) {
  const page = window.location.href
  const res = await fetch(url, init)
  if (res.ok) {
    changed = true
    // Opened while it was being saved.
    if (window.location.href !== page) queryClient.invalidateQueries()
  }
  return res
}

export async function send(url: string, method: 'POST' | 'PUT' | 'DELETE' | 'PATCH', body?: unknown) {
  const res = await change(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  checkSession(res)
  if (!res.ok) throw new Error(await res.text())
}

/**
 * `signIn`: this server has a sign-in. Without one (locally), everyone counts as signed in.
 * `visitors`: people can look around without signing in.
 */
export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: () => getJson<{ signIn: boolean; signedIn: boolean; visitors: boolean }>('/api/session'),
    retry: false,
  })
}

/**
 * Whether to offer changes and what only the owner sees. Only for looks: the server is what
 * refuses them to visitors.
 */
export const useOwner = () => useSession().data?.signedIn !== false

/** The logged-in GitHub user; nothing for visitors. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => getJson<{ login: string; name: string | null; avatarUrl: string }>('/api/me'),
    enabled: useOwner(),
  })
}

// Matches what `connection` in crates/server sends.
export type ConnectionInfo = {
  /** Null when they can't be read; `error` says why, unless the token just doesn't list them. */
  missingScopes: { scope: string; why: string }[] | null
  error: string | null
  signIn: boolean
  tokenFromEnv: boolean
  modrinthToken: boolean
  portfolioKeys: boolean
  /** The path of projects.toml, or the GitHub repo it's in. */
  store: string
  cloneDir: string | null
}

/** What the server is connected to; nothing for visitors. */
export function useConnection() {
  return useQuery({
    queryKey: ['connection'],
    queryFn: () => getJson<ConnectionInfo>('/api/connection'),
    enabled: useOwner(),
  })
}

// Matches notifications::Notification in crates/core.
export type Notification = {
  id: string
  repo: string
  title: string
  kind: string
  reason: string
  unread: boolean
  updatedAt: string
  url: string
}

/** Read and unread notifications, shared by the Inbox and the sidebar's unread badge. */
export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => getJson<Notification[]>('/api/notifications?all'),
    enabled: useOwner(),
  })
}

// Matches ideas::Idea in crates/core.
export type Idea = {
  repo: string
  number: number
  title: string
  body: string
  url: string
  createdAt: string
  author: string | null
  authorAvatar: string | null
}

/** Open ideas of the selected projects, newest first. */
export function useIdeas() {
  return useQuery({ queryKey: ['ideas'], queryFn: () => getJson<Idea[]>('/api/ideas') })
}

/** Clears the server's GitHub cache, then refetches every query on the page. */
export async function refreshAll(queryClient: QueryClient) {
  await send('/api/refresh', 'POST')
  await queryClient.invalidateQueries()
}
