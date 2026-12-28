import { useQuery } from '@tanstack/react-query'

import { getJson } from '@/api'
import type { Issue } from '@/components/issue-row'
import type { Status } from '@/components/status-icon'

// Match board::{Board, Card} in crates/core.
export type Card = Issue & {
  repo: string
  createdAt: string
  status: Status
  dueOn: string | null
  summary: string | null
  comments: number
  subIssues: { total: number; completed: number }
  hasBoard: boolean
}
export type Board = { cards: Card[]; truncated: string[] }

export const BOARD_KEY = ['board']

/** Open issues of the selected projects and the last closed ones, with their status. */
export const useBoard = () => useQuery({ queryKey: BOARD_KEY, queryFn: () => getJson<Board>('/api/board') })
