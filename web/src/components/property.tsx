/** A name and value in a properties panel's `<dl>`; says "None" when there's no value. */
export function Property({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1.5 text-xs text-muted-foreground">{name}</dt>
      <dd>{children || <span className="text-muted-foreground">None</span>}</dd>
    </div>
  )
}
