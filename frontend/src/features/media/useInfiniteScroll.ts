import { useEffect, useRef } from 'react'

/**
 * Calls `onLoadMore` when the returned sentinel scrolls into view. Does
 * nothing without IntersectionObserver (a "Load more" button remains).
 */
export function useInfiniteScroll<T extends Element>(
  enabled: boolean,
  onLoadMore: () => void,
  rootMargin = '600px',
) {
  const ref = useRef<T>(null)
  const callback = useRef(onLoadMore)
  useEffect(() => {
    callback.current = onLoadMore
  })
  useEffect(() => {
    const node = ref.current
    if (!enabled || !node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) callback.current()
      },
      { rootMargin },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [enabled, rootMargin])
  return ref
}
