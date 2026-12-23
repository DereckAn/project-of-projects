/** HTML that GitHub rendered from Markdown and sanitized. Never pass any other HTML. */
export function Markdown({ html }: { html: string }) {
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}
