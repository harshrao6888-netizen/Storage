import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { VIEW_MODE_STORAGE_KEY, ViewModeContext } from '@/context/view-mode-context'
import type { ViewMode } from '@/types/preferences'
import { readPreference, writePreference } from '@/utils/storage'

function isViewMode(value: unknown): value is ViewMode {
  return value === 'grid' || value === 'list'
}

export function ViewModeProvider({ children }: { children: ReactNode }) {
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    const stored = readPreference(VIEW_MODE_STORAGE_KEY)
    return isViewMode(stored) ? stored : 'grid'
  })

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode)
    writePreference(VIEW_MODE_STORAGE_KEY, mode)
  }, [])

  const toggleViewMode = useCallback(() => {
    setViewModeState((current) => {
      const next: ViewMode = current === 'grid' ? 'list' : 'grid'
      writePreference(VIEW_MODE_STORAGE_KEY, next)
      return next
    })
  }, [])

  const value = useMemo(
    () => ({ viewMode, setViewMode, toggleViewMode }),
    [viewMode, setViewMode, toggleViewMode],
  )

  return <ViewModeContext.Provider value={value}>{children}</ViewModeContext.Provider>
}
