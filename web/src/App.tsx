import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import BoardPage from './Board'
import CalendarPage from './Calendar'
import Catalog from './Catalog'
import CommitDiffPage from './CommitDiff'
import Dashboard from './Dashboard'
import IdeasPage from './Ideas'
import InboxPage from './Inbox'
import IssueDetailPage from './IssueDetail'
import IssuesPage from './Issues'
import ProjectPage from './Project'
import PullDetailPage from './PullDetail'
import SettingsPage from './Settings'
import SignInPage from './SignIn'
import TimelinePage from './Timeline'
import { pageChanged, useSession } from './api'
import { useSettings } from './lib/settings'

/** Pages that ask visitors to sign in. */
const OWNER_ONLY = ['/inbox', '/settings', '/sign-in']

/**
 * Opens links to other pages without loading the app again, which would forget what it had
 * fetched. The browser does the rest: address, back button, scrolling and focus. In one
 * without the Navigation API links work too, only slower.
 */
export default function App() {
  useSettings()
  const [visit, setVisit] = useState(0)
  useEffect(() => {
    if (!('navigation' in window)) return
    const open = (e: NavigateEvent) => {
      const { pathname } = new URL(e.destination.url)
      // Signing in or out has to load the app again: nothing of the owner may stay in memory.
      const load = pathname.startsWith('/api/') || pathname === '/sign-in' || pathname === '/'
      if (load || !e.canIntercept || e.hashChange || e.downloadRequest !== null || e.navigationType === 'reload') return
      e.intercept({
        handler: async () => {
          pageChanged()
          // Drawn before the browser scrolls to where the page was.
          flushSync(() => setVisit((n) => n + 1))
        },
      })
    }
    navigation.addEventListener('navigate', open)
    return () => navigation.removeEventListener('navigate', open)
  }, [])
  // A new key: every visit starts as if the page had just loaded, except for what was fetched.
  return <Page key={visit} />
}

// ponytail: path matching by hand; switch to a router once there are more pages.
function Page() {
  const session = useSession()
  // Nothing until it's known, or every request of the page would fail online.
  if (session.isPending) return null
  // If it can't be read, the page itself says what's wrong.
  const path = window.location.pathname
  if (session.data?.signedIn === false) {
    const { visitors } = session.data
    if (!visitors || OWNER_ONLY.includes(path)) return <SignInPage visitors={visitors} />
  }
  if (path === '/inbox') return <InboxPage />
  if (path === '/issues') return <IssuesPage />
  if (path === '/board') return <BoardPage />
  if (path === '/calendar') return <CalendarPage />
  if (path === '/timeline') return <TimelinePage />
  if (path === '/ideas') return <IdeasPage />
  if (path === '/settings') return <SettingsPage />
  const commit = path.match(/^\/projects\/([^/]+\/[^/]+)\/commits\/([0-9a-f]+)$/i)
  if (commit) return <CommitDiffPage repo={commit[1]} sha={commit[2]} />
  const issue = path.match(/^\/projects\/([^/]+\/[^/]+)\/issues\/(\d+)\/?$/)
  if (issue) return <IssueDetailPage repo={issue[1]} number={Number(issue[2])} />
  const pull = path.match(/^\/projects\/([^/]+\/[^/]+)\/pulls\/(\d+)\/?$/)
  if (pull) return <PullDetailPage repo={pull[1]} number={Number(pull[2])} />
  const project = path.match(/^\/projects\/([^/]+\/[^/]+)\/?$/)
  if (project) return <ProjectPage repo={project[1]} />
  if (/^\/projects\/?$/.test(path)) return <Catalog />
  return <Dashboard />
}
