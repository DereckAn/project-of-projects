import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from '@/components/ui/avatar'
import { cn } from '@/lib/utils'

/** A GitHub user's avatar with their login as the tooltip and fallback. */
export function PersonAvatar({
  login,
  avatarUrl,
  className,
}: {
  login: string | null
  avatarUrl: string | null | undefined
  className?: string
}) {
  const name = login ?? 'unknown'
  return (
    <Avatar size="sm" className={cn('size-5', className)} title={name}>
      {avatarUrl && <AvatarImage src={avatarUrl} alt={name} />}
      <AvatarFallback className="text-[9px]">{name.slice(0, 2).toUpperCase()}</AvatarFallback>
    </Avatar>
  )
}

/** Overlapping avatars, e.g. an issue's assignees. */
export function PeopleAvatars({ people }: { people: { login: string; avatarUrl: string }[] }) {
  if (people.length === 0) return null
  return (
    <AvatarGroup>
      {people.map((p) => (
        <PersonAvatar key={p.login} login={p.login} avatarUrl={p.avatarUrl} />
      ))}
    </AvatarGroup>
  )
}
