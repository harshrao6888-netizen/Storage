import { useCallback, useMemo, useRef, useState } from 'react'

export interface Selection {
  /** Selected keys that are still present in the list. */
  selected: ReadonlySet<string>
  count: number
  isSelected: (key: string) => boolean
  /** Toggle one key; with `range`, select everything from the last toggled key. */
  toggle: (key: string, range?: boolean) => void
  selectAll: () => void
  clear: () => void
}

/** Multi-selection over an ordered list of keys (in-memory only). */
export function useSelection(keys: readonly string[]): Selection {
  const [raw, setRaw] = useState<ReadonlySet<string>>(() => new Set())
  const anchor = useRef<string | null>(null)

  // Items that disappeared (trashed, moved, filtered out) drop out of the selection.
  const selected = useMemo(() => {
    const present = new Set(keys)
    return new Set([...raw].filter((key) => present.has(key)))
  }, [keys, raw])

  const toggle = useCallback(
    (key: string, range = false) => {
      setRaw((prev) => {
        const next = new Set(prev)
        const from = anchor.current ? keys.indexOf(anchor.current) : -1
        const to = keys.indexOf(key)
        if (range && from >= 0 && to >= 0) {
          const [start, end] = from < to ? [from, to] : [to, from]
          for (const k of keys.slice(start, end + 1)) next.add(k)
        } else if (next.has(key)) {
          next.delete(key)
        } else {
          next.add(key)
        }
        return next
      })
      anchor.current = key
    },
    [keys],
  )

  const selectAll = useCallback(() => setRaw(new Set(keys)), [keys])
  const clear = useCallback(() => {
    anchor.current = null
    setRaw(new Set())
  }, [])

  return {
    selected,
    count: selected.size,
    isSelected: (key) => selected.has(key),
    toggle,
    selectAll,
    clear,
  }
}
