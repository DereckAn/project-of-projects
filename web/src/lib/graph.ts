/** Round values from 0 up to at least `max`, in at most 5 steps of 1, 2 or 5 × 10ⁿ. */
export function axisTicks(max: number): number[] {
  const rough = Math.max(max, 1) / 5
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power)
  const count = Math.max(1, Math.ceil(max / step))
  return Array.from({ length: count + 1 }, (_, i) => i * step)
}
