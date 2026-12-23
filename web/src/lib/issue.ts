/** An issue's page in the dashboard. */
export const issueHref = (repo: string, number: number) => `/projects/${repo}/issues/${number}`

const LIST_KEY = 'issue-list'

/** Remembers, for this browser tab, the list an issue is opened from. */
export function rememberList(hrefs: string[]) {
  sessionStorage.setItem(LIST_KEY, JSON.stringify(hrefs))
}

/** The issues before and after `href` in the list it was opened from, if any. */
export function issueNeighbors(href: string): { previous?: string; next?: string } {
  const list: string[] = JSON.parse(sessionStorage.getItem(LIST_KEY) ?? '[]')
  const at = list.indexOf(href)
  return at < 0 ? {} : { previous: list[at - 1], next: list[at + 1] }
}
