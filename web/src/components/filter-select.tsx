/** A native select whose first option clears the filter. */
export function FilterSelect({
  name,
  all,
  value,
  onChange,
  children,
}: {
  name: string
  all: string
  value: string
  onChange: (value: string) => void
  children: React.ReactNode
}) {
  return (
    <select
      aria-label={name}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 max-w-48 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <option value="">{all}</option>
      {children}
    </select>
  )
}
