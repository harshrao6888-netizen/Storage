import { describe, expect, it } from 'vitest'
import { formatBytes } from '@/utils/formatBytes'
import { usagePercent } from '@/utils/usage'

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [1536, '1.5 KB'],
    [1024 ** 2, '1 MB'],
    [1.5 * 1024 ** 3, '1.5 GB'],
    [1024 ** 4, '1 TB'],
    [2.25 * 1024 ** 4, '2.3 TB'],
    [1024 ** 5, '1 PB'],
    [1024 ** 6, '1024 PB'],
    [1024 * 1024 - 1, '1 MB'],
  ])('formats %d bytes as %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })

  it('treats invalid and negative values as zero', () => {
    expect(formatBytes(-5)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B')
  })

  it('supports a custom precision', () => {
    expect(formatBytes(1.234 * 1024 ** 3, 2)).toBe('1.23 GB')
  })
})

describe('usagePercent', () => {
  it('computes and clamps the percentage', () => {
    expect(usagePercent(50, 200)).toBe(25)
    expect(usagePercent(300, 200)).toBe(100)
    expect(usagePercent(10, 0)).toBe(0)
    expect(usagePercent(-1, 10)).toBe(0)
  })
})
