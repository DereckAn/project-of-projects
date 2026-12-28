import {
  CalendarBlankIcon,
  ChartPieSliceIcon,
  FolderIcon,
  KanbanIcon,
  LightbulbIcon,
  ListChecksIcon,
  RowsIcon,
  TrayIcon,
} from '@phosphor-icons/react'

/** The pages `/` can open, also listed in the command palette. */
export const PAGES = [
  { href: '/dashboard', label: 'Dashboard', icon: ChartPieSliceIcon },
  { href: '/inbox', label: 'Inbox', icon: TrayIcon },
  { href: '/projects', label: 'Projects', icon: FolderIcon },
  { href: '/issues', label: 'Issues', icon: ListChecksIcon },
  { href: '/board', label: 'Board', icon: KanbanIcon },
  { href: '/calendar', label: 'Calendar', icon: CalendarBlankIcon },
  { href: '/timeline', label: 'Timeline', icon: RowsIcon },
  { href: '/ideas', label: 'Ideas', icon: LightbulbIcon },
]
