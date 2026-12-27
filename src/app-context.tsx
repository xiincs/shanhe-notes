import { createContext, useContext, useEffect } from 'react'
import type { Session } from './data'

export interface AppContextValue {
  session?: Session
  refreshSession: () => void
  openSearch: () => void
}

export const AppContext = createContext<AppContextValue>({
  refreshSession: () => {},
  openSearch: () => {},
})

export const useApp = () => useContext(AppContext)

export const PageLabelContext = createContext<(label?: string) => void>(() => {})

export function usePageLabel(label?: string) {
  const setLabel = useContext(PageLabelContext)
  useEffect(() => {
    setLabel(label)
    return () => setLabel(undefined)
  }, [label, setLabel])
}
