import { GithubLogoIcon } from '@phosphor-icons/react'

import { buttonVariants } from '@/components/ui/button'

/** Why the server sent the browser back here, see `callback` in crates/server/src/auth.rs. */
const ERRORS: Record<string, string> = {
  'not-owner': "That GitHub account can't use this dashboard.",
  cancelled: "Signing in wasn't finished. Try again.",
  github: "GitHub didn't let you in. Try again in a moment.",
}

/** For the owner. Where visitors are welcome, it also leads back to what they can see. */
export default function SignInPage({ visitors }: { visitors: boolean }) {
  const error = ERRORS[new URLSearchParams(window.location.search).get('error') ?? '']
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-2xl border bg-card p-8 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
          P
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">project-of-projects</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Only its owner can sign in.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <a href="/api/auth/sign-in" className={buttonVariants({ size: 'lg', className: 'w-full' })}>
          <GithubLogoIcon weight="fill" /> Sign in with GitHub
        </a>
        {visitors && (
          <a href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Look around without signing in
          </a>
        )}
      </div>
    </main>
  )
}
