import { useQuery } from '@tanstack/react-query'

import { getJson } from '@/api'

// Matches pulls::OpenPull in crates/core.
export type OpenPull = {
  repo: string
  number: number
  title: string
  updatedAt: string
  author: string | null
  isDraft: boolean
  /** Null when it comes from a fork. */
  branch: string | null
  /** The commit to merge, so nothing pushed since is merged unseen. */
  sha: string
  mergeState: string
  checks: string | null
  method: string
}

/** Every open pull request of the selected projects. */
export const usePulls = () => useQuery({ queryKey: ['pulls'], queryFn: () => getJson<OpenPull[]>('/api/pulls') })
