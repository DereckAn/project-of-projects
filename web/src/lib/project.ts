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
  { dot: 'bg-violet-400', chip: 'bg-violet-400/20 text-violet-400' },
  { dot: 'bg-sky-400', chip: 'bg-sky-400/20 text-sky-400' },
  { dot: 'bg-orange-400', chip: 'bg-orange-400/20 text-orange-400' },
  { dot: 'bg-emerald-400', chip: 'bg-emerald-400/20 text-emerald-400' },
  { dot: 'bg-rose-400', chip: 'bg-rose-400/20 text-rose-400' },
  { dot: 'bg-amber-400', chip: 'bg-amber-400/20 text-amber-400' },
  { dot: 'bg-indigo-400', chip: 'bg-indigo-400/20 text-indigo-400' },
  { dot: 'bg-teal-400', chip: 'bg-teal-400/20 text-teal-400' },
]

/** A stable color per repo name. */
export function projectColor(repo: string): (typeof COLORS)[number] {
  let hash = 0
  for (const ch of repo) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length]
}

export const repoName = (repo: string) => repo.split('/').pop() ?? repo
