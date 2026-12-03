import { createContext } from 'react'
import type { ResolvedTheme, Theme } from '@/types/preferences'

export interface ThemeContextValue {
  theme: Theme
  resolvedTheme: ResolvedTheme
  setTheme: (theme: Theme) => void
}

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined)

export const THEME_STORAGE_KEY = 'personal-drive:theme'
