import Catalog from './Catalog'
import CommitDiffPage from './CommitDiff'
import ProjectPage from './Project'

// ponytail: path matching by hand; switch to a router once there are more pages.
export default function App() {
  const path = window.location.pathname
  const commit = path.match(/^\/projects\/([^/]+\/[^/]+)\/commits\/([0-9a-f]+)$/i)
  if (commit) return <CommitDiffPage repo={commit[1]} sha={commit[2]} />
  const project = path.match(/^\/projects\/([^/]+\/[^/]+)\/?$/)
  if (project) return <ProjectPage repo={project[1]} />
  return <Catalog />
}
