const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const

/**
 * Human-readable size using binary (1024) multiples, e.g. 1610612736 → "1.5 GB".
 * Trailing ".0" is dropped ("1 GB"). Invalid or negative input renders "0 B".
 */
export function formatBytes(bytes: number, fractionDigits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  if (unit === 0) return `${Math.round(value)} B`
  const fixed = value.toFixed(fractionDigits)
  // Rounding can carry into the next unit (e.g. 1023.96 KB → "1024.0 KB").
  if (Number(fixed) >= 1024 && unit < UNITS.length - 1) {
    return `${(value / 1024).toFixed(fractionDigits).replace(/\.0+$/, '')} ${UNITS[unit + 1]}`
  }
  return `${fixed.replace(/\.0+$/, '')} ${UNITS[unit]}`
}
