import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowSquareOutIcon,
  CaretDownIcon,
  DownloadSimpleIcon,
  PackageIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'

import { Notice } from '@/components/app-shell'
import { CopyButton } from '@/components/copy-button'
import { NewReleaseDialog } from '@/components/new-release'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/calendar'
import { fileSize } from '@/lib/utils'

import { getJson, useOwner } from './api'

// Matches releases::Published in crates/core.
type Published = {
  releases: Release[]
  packages: Package[] | null
  packagesError: string | null
}

type Release = {
  tagName: string
  name: string | null
  url: string
  publishedAt: string | null
  isPrerelease: boolean
  isDraft: boolean
  assets: { name: string; size: number; downloadCount: number; downloadUrl: string }[]
}

type Package = {
  name: string
  packageType: string
  visibility: string
  versionCount: number
  updatedAt: string
  url: string
}

const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`

/**
 * How to get the newest version of a package. Null for Maven: its name doesn't say where
 * the group ends and the artifact starts, so the package's own page has to.
 */
function installCommand(p: Package, repo: string): string | null {
  // GitHub's registries want the owner in lowercase.
  const owner = repo.split('/')[0].toLowerCase()
  switch (p.packageType) {
    case 'container':
      return `docker pull ghcr.io/${owner}/${p.name}`
    case 'npm':
      return `npm install @${owner}/${p.name} --@${owner}:registry=https://npm.pkg.github.com`
    case 'nuget':
      return `dotnet add package ${p.name} --source https://nuget.pkg.github.com/${owner}/index.json`
    case 'rubygems':
      return `gem install ${p.name} --source https://rubygems.pkg.github.com/${owner}`
    default:
      return null
  }
}

/** The project page's Releases tab: every version with its files, then the packages. */
export function ProjectReleases({ repo }: { repo: string }) {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const owner = useOwner()
  // Changing it empties the form.
  const [formKey, setFormKey] = useState(0)
  const published = useQuery({
    queryKey: ['project-releases', repo],
    queryFn: () => getJson<Published>(`/api/projects/${repo}/releases`),
  })

  if (published.isPending) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>
    )
  }
  if (published.isError) return <Notice tone="error">{published.error.message}</Notice>
  const { releases, packages, packagesError } = published.data

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        {owner && (
          <>
            <Button size="sm" className="self-end" onClick={() => setCreating(true)}>
              <PlusIcon /> New release
            </Button>
            <NewReleaseDialog
              key={formKey}
              repo={repo}
              open={creating}
              setOpen={setCreating}
              onPublished={(finished) => {
                if (finished) {
                  setCreating(false)
                  setFormKey((k) => k + 1)
                }
                // The server dropped its cache, so this shows the new version everywhere.
                queryClient.invalidateQueries()
              }}
            />
          </>
        )}
        {releases.length === 0 ? (
          <p className="text-sm text-muted-foreground">No releases yet.</p>
        ) : (
          <>
            <div className="divide-y overflow-hidden rounded-xl bg-card ring-1 ring-border">
              {releases.map((r, i) => (
                // Drafts can share a tag, but every release has its own page.
                <ReleaseItem key={r.url} r={r} open={i === 0} />
              ))}
            </div>
            <GitHubLink href={`https://github.com/${repo}/releases`}>All releases on GitHub</GitHubLink>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">Packages</h2>
        {packagesError && <Notice>{owner ? packagesError : 'Packages are only shown to the owner.'}</Notice>}
        {packages?.length === 0 && (
          <p className="text-sm text-muted-foreground">No packages linked to this repo.</p>
        )}
        {packages && packages.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-xl bg-card ring-1 ring-border">
            {packages.map((p) => (
              <PackageItem key={`${p.packageType}/${p.name}`} p={p} repo={repo} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function ReleaseItem({ r, open }: { r: Release; open: boolean }) {
  const downloads = r.assets.reduce((sum, a) => sum + a.downloadCount, 0)
  return (
    <details open={open} className="group/release">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm compact:py-1.5">
        <CaretDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-not-open/release:-rotate-90" />
        <span className="min-w-0 font-medium break-words">{r.name || r.tagName}</span>
        {r.name && r.name !== r.tagName && (
          <code className="font-mono text-xs text-muted-foreground">{r.tagName}</code>
        )}
        {r.isPrerelease && <Badge variant="outline">pre-release</Badge>}
        {r.isDraft && <Badge variant="outline">draft</Badge>}
        <span className="w-full pl-7 text-xs text-muted-foreground tabular-nums sm:ml-auto sm:w-auto sm:pl-0">
          {r.assets.length > 0 && `${count(r.assets.length, 'file')} · ${count(downloads, 'download')} · `}
          {r.publishedAt ? formatDate(r.publishedAt) : 'unpublished'}
        </span>
      </summary>
      <div className="border-t bg-muted/20 px-4 py-2">
        {r.assets.length === 0 && <p className="py-1.5 text-sm text-muted-foreground">No files attached.</p>}
        <ul>
          {r.assets.map((a) => (
            <li key={a.name} className="flex flex-wrap items-center gap-x-3 py-1.5 text-sm">
              <a
                href={a.downloadUrl}
                title={`Download ${a.name}`}
                className="flex w-full min-w-0 items-center gap-2 hover:underline sm:w-auto sm:flex-1"
              >
                <DownloadSimpleIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 break-all">{a.name}</span>
              </a>
              <span className="pl-6 text-xs text-muted-foreground tabular-nums sm:pl-0 sm:text-right">
                {fileSize(a.size)}
                <span className="ml-3 sm:inline-block sm:w-24">{count(a.downloadCount, 'download')}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="py-1.5">
          <GitHubLink href={r.url}>Release notes on GitHub</GitHubLink>
        </div>
      </div>
    </details>
  )
}

function PackageItem({ p, repo }: { p: Package; repo: string }) {
  const command = installCommand(p, repo)
  return (
    <li className="flex flex-col gap-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <PackageIcon className="size-4 shrink-0 text-muted-foreground" />
        <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0 font-medium break-all hover:underline">
          {p.name}
        </a>
        <Badge variant="secondary">{p.packageType}</Badge>
        {p.visibility !== 'public' && <Badge variant="outline">{p.visibility}</Badge>}
        <span className="w-full pl-7 text-xs text-muted-foreground tabular-nums sm:ml-auto sm:w-auto sm:pl-0">
          {count(p.versionCount, 'version')} · updated {formatDate(p.updatedAt)}
        </span>
      </div>
      {command ? (
        <div className="flex items-center gap-1 rounded-md bg-muted/50 py-1 pr-1 pl-3">
          <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">{command}</code>
          <CopyButton text={command} label={`Copy the install command for ${p.name}`} />
        </div>
      ) : (
        <GitHubLink href={p.url}>Install instructions on GitHub</GitHubLink>
      )}
    </li>
  )
}

function GitHubLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      {children} <ArrowSquareOutIcon className="size-3.5" />
    </a>
  )
}
