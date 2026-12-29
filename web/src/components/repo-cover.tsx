import { useState } from 'react'

import { ProjectChip } from '@/components/app-shell'

/** A repo's cover image, or its chip without one. Fills its parent. */
export function RepoCover({ repo, cover }: { repo: string; cover: string | null }) {
  const [failed, setFailed] = useState(false)
  if (!cover || failed) {
    return (
      <div className="flex h-full items-center justify-center">
        <ProjectChip repo={repo} className="size-12 text-sm" />
      </div>
    )
  }
  return (
    <img
      // Through the server's image proxy, so private repos' covers load too.
      src={`/api/img/${repo}/${cover.replace(/^\//, '')}`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  )
}
