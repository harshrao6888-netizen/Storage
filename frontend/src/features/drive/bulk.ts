/** Maximum number of item requests in flight during a bulk action. */
export const BULK_CONCURRENCY = 3

export interface BulkResult<T> {
  succeeded: T[]
  failed: { item: T; error: unknown }[]
}

/** Run `task` for every item with bounded concurrency; never rejects. */
export async function runBulk<T>(
  items: readonly T[],
  task: (item: T) => Promise<unknown>,
  concurrency = BULK_CONCURRENCY,
): Promise<BulkResult<T>> {
  const result: BulkResult<T> = { succeeded: [], failed: [] }
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next]
      next += 1
      try {
        await task(item)
        result.succeeded.push(item)
      } catch (error) {
        result.failed.push({ item, error })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return result
}

/** e.g. "4 moved, 1 failed" / "2 moved to trash". */
export function bulkSummary(succeeded: number, failed: number, verb: string): string {
  if (failed === 0) return `${succeeded} ${verb}`
  if (succeeded === 0) return `${failed} failed`
  return `${succeeded} ${verb}, ${failed} failed`
}
