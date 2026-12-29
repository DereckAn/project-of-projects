import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { queryClient } from './api'
import App from './App.tsx'
import { getSettings } from './lib/settings'

// `/` opens the start page. The Dashboard has its own path, so links to it always work.
if (window.location.pathname === '/') window.history.replaceState(null, '', getSettings().startPage)

// Going back can bring the whole app back as it was left, with what the owner had fetched, even
// after signing out.
window.addEventListener('pageshow', (e) => {
  if (e.persisted) window.location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
