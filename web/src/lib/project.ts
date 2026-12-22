// Short code and color for a repo, so it reads the same in the sidebar, lists and pages.

/** `project-of-projects` → `POP`, `bevy_game` → `BG`, `Quakboard` → `QUA`. */
export function projectCode(repo: string): string {
  const name = repo.split('/').pop() ?? repo
  const words = name.split(/[-_.\s]+/).filter(Boolean)
  const code = words.length > 1 ? words.map((w) => w[0]).join('') : name.slice(0, 3)
  return code.slice(0, 3).toUpperCase()
}

// Full class names so Tailwind sees them.
const COLORS = [
  { dot: 'bg-violet-400', chip: 'bg-violet-500/15 text-violet-300' },
  { dot: 'bg-sky-400', chip: 'bg-sky-500/15 text-sky-300' },
  { dot: 'bg-orange-400', chip: 'bg-orange-500/15 text-orange-300' },
  { dot: 'bg-emerald-400', chip: 'bg-emerald-500/15 text-emerald-300' },
  { dot: 'bg-rose-400', chip: 'bg-rose-500/15 text-rose-300' },
  { dot: 'bg-amber-400', chip: 'bg-amber-500/15 text-amber-300' },
  { dot: 'bg-indigo-400', chip: 'bg-indigo-500/15 text-indigo-300' },
  { dot: 'bg-teal-400', chip: 'bg-teal-500/15 text-teal-300' },
]

/** A stable color per repo name. */
export function projectColor(repo: string): (typeof COLORS)[number] {
  let hash = 0
  for (const ch of repo) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length]
}

export const repoName = (repo: string) => repo.split('/').pop() ?? repo
