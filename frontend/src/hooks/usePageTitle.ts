import { useEffect } from 'react'

export const APP_NAME = 'Personal Drive'

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`
  }, [title])
}
