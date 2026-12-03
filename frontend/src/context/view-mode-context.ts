import { createContext } from 'react'
import type { ViewMode } from '@/types/preferences'

export interface ViewModeContextValue {
  viewMode: ViewMode
  setViewMode: (mode: ViewMode) => void
  toggleViewMode: () => void
}

export const ViewModeContext = createContext<ViewModeContextValue | undefined>(undefined)

export const VIEW_MODE_STORAGE_KEY = 'personal-drive:view-mode'
