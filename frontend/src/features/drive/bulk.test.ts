import { describe, expect, it } from 'vitest'
import { bulkSummary, runBulk } from '@/features/drive/bulk'

describe('runBulk', () => {
  it('runs with bounded concurrency and collects failures', async () => {
    let active = 0
    let peak = 0
    const result = await runBulk([1, 2, 3, 4, 5, 6, 7], async (n) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 2))
      active -= 1
      if (n === 4) throw new Error('nope')
    })
    expect(peak).toBe(3)
    expect(result.succeeded.sort()).toEqual([1, 2, 3, 5, 6, 7])
    expect(result.failed.map((f) => f.item)).toEqual([4])
  })

  it('summarises results', () => {
    expect(bulkSummary(4, 1, 'moved')).toBe('4 moved, 1 failed')
    expect(bulkSummary(2, 0, 'moved')).toBe('2 moved')
    expect(bulkSummary(0, 3, 'moved')).toBe('3 failed')
  })
})
