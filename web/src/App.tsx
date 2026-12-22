import Catalog from './Catalog'
import CommitDiffPage from './CommitDiff'

// ponytail: path matching by hand; switch to a router once there are more pages.
export default function App() {
  const commit = window.location.pathname.match(/^\/projects\/([^/]+\/[^/]+)\/commits\/([0-9a-f]+)$/i)
  if (commit) return <CommitDiffPage repo={commit[1]} sha={commit[2]} />
  return <Catalog />
}
