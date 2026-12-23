const isRelative = (url: string) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)

/**
 * Makes GitHub's README HTML work on our page: relative images go through the image
 * proxy (so private repos work), relative links go to GitHub, and heading links jump
 * within the page.
 */
export function prepareReadme(html: string, repo: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // Relative URLs start from the README's own folder, e.g. `.github/README.md`.
  const file = doc.querySelector('[data-path]')?.getAttribute('data-path') ?? ''
  const base = new URL(file, 'http://repo/')
  /** `../a.png` → `/a.png`, from the repo's root. */
  const inRepo = (url: string) => {
    const { pathname, hash } = new URL(url, base)
    return { path: pathname, hash }
  }

  for (const img of doc.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src')!
    if (isRelative(src)) img.setAttribute('src', `/api/img/${repo}${inRepo(src).path}`)
  }
  for (const source of doc.querySelectorAll('source[srcset]')) {
    const src = source.getAttribute('srcset')!
    // ponytail: one URL only; lists with sizes ("a.png 1x, b.png 2x") stay as they are.
    if (isRelative(src) && !/[\s,]/.test(src)) {
      source.setAttribute('srcset', `/api/img/${repo}${inRepo(src).path}`)
    }
  }
  // GitHub puts the id on an icon link next to the heading; move it to the heading.
  for (const anchor of doc.querySelectorAll('.markdown-heading > a.anchor')) {
    const wrapper = anchor.parentElement!
    const heading = wrapper.querySelector('h1, h2, h3, h4, h5, h6')
    if (!heading) continue
    heading.id = anchor.id
    wrapper.replaceWith(heading)
  }
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')!
    if (href.startsWith('#')) {
      a.setAttribute('href', `#user-content-${href.slice(1)}`)
      continue
    }
    if (isRelative(href)) {
      const { path, hash } = inRepo(href)
      a.setAttribute('href', `https://github.com/${repo}/blob/HEAD${path}${hash}`)
    }
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noreferrer')
  }
  return (doc.querySelector('article') ?? doc.body).innerHTML
}
