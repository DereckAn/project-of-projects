/** An issue's page in the dashboard. */
export const issueHref = (repo: string, number: number) => `/projects/${repo}/issues/${number}`

/** A pull request's page in the dashboard. */
export const pullHref = (repo: string, number: number) => `/projects/${repo}/pulls/${number}`

/** The dashboard's page for a GitHub issue, pull request or commit; null for anything else. */
export function localHref(url: string): string | null {
  const m = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(issues|pull|commit)\/([0-9a-f]+)(?=$|[/?#])/)
  if (!m) return null
  const [, repo, kind, id] = m
  if (kind === 'commit') return `/projects/${repo}/commits/${id}`
  return kind === 'issues' ? issueHref(repo, Number(id)) : pullHref(repo, Number(id))
}

/** Link props for a GitHub URL: its page here if it has one, else GitHub in a new tab. */
export function linkTo(url: string) {
  const href = localHref(url)
  return href ? { href } : { href: url, target: '_blank', rel: 'noreferrer' }
}

/** " as not planned"; plain "closed" already means completed. */
export const closedAs = (reason: string | null) =>
  reason === 'NOT_PLANNED' || reason === 'DUPLICATE' ? ` as ${reason.toLowerCase().replace('_', ' ')}` : ''

const LIST_KEY = 'issue-list'

/** Remembers, for this browser tab, the list an issue is opened from. */
export function rememberList(hrefs: string[]) {
  sessionStorage.setItem(LIST_KEY, JSON.stringify(hrefs))
}

/** Where `href` is in the list it was opened from, and the issues around it. Null if it isn't in one. */
export function listPosition(href: string) {
  const list: string[] = JSON.parse(sessionStorage.getItem(LIST_KEY) ?? '[]')
  const at = list.indexOf(href)
  if (at < 0) return null
  return { place: at + 1, total: list.length, previous: list[at - 1] as string | undefined, next: list[at + 1] as string | undefined }
}
