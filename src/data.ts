import { device, localFiles } from './mode'
import { useCallback, useEffect, useState } from 'react'

export type Visibility = 'public' | 'private'

// Same range as the server. Keeping safe integer keys preserves existing
// IndexedDB rows, history entries and folder order without a data rewrite.
export function randomNoteId() {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2))
  return ((high & 0xfffff) + 0x100000) * 0x100000000 + low
}

export interface LinkRef {
  id: number
  title: string
}

export interface Note {
  notebook?: string
  local?: boolean
  id: number
  title: string
  summary: string
  body?: string
  tags: string[]
  visibility: Visibility
  shared?: boolean
  pinned: boolean
  createdAt: string
  updatedAt: string
  backlinks?: LinkRef[]
}

export interface TagCount {
  name: string
  count: number
}

export interface NoteInput {
  notebook?: string
  title: string
  body: string
  tags: string[]
  visibility: Visibility
  pinned: boolean
}

export interface Profile {
  displayName?: string
  avatar?: string
  level?: string
}

export interface NotebookMove {
  id: number
  updatedAt: string
  notebook: string
}

export interface Session {
  mode?: 'sso' | 'standalone' | 'local'
  cardNumber?: string
  notebooks?: boolean
  batchMove?: boolean
  signedIn: boolean
  owner: boolean
  local?: boolean
  profile?: Profile
}

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (localFiles) return (await import('./localFolder')).folderApi(path, init) as Promise<T>
  if (device) return (await import('./device')).deviceApi(path, init) as Promise<T>
  return webApi(path, init)
}

export async function webApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers })
  } catch {
    throw new ApiError(0, '网络连接失败，请稍后重试')
  }
  if (!response.ok) {
    let message = '请求失败，请稍后重试'
    try {
      const data = (await response.json()) as { error?: string }
      if (data.error) message = data.error
    } catch {
      // Keep the generic message when the body is not JSON.
    }
    throw new ApiError(response.status, message)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export function dateLabel(iso: string, withYear = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  const monthDay = `${pad(date.getMonth() + 1)}.${pad(date.getDate())}`
  return withYear ? `${date.getFullYear()}.${monthDay}` : monthDay
}

export function readingMinutes(body: string): number {
  const cjk = (body.match(/[㐀-鿿]/g) ?? []).length
  const words = (body.match(/[A-Za-z0-9]+/g) ?? []).length
  return Math.max(1, Math.round((cjk + words) / 350))
}

export function safeAvatar(value?: string): string {
  return typeof value === 'string' && value.startsWith('data:image/webp;base64,') && value.length <= 260000
    ? value
    : '/avatar.svg'
}

export interface Fetched<T> {
  data?: T
  error?: string
  loading: boolean
  reload: () => void
  setData: (data: T) => void
}

export function useFetch<T>(url: string | null, initial?: () => T | undefined): Fetched<T> {
  const [data, setData] = useState<T | undefined>(initial)
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(Boolean(url))
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!url) {
      setData(undefined)
      setError(undefined)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(undefined)
    api<T>(url, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setData(value)
          setLoading(false)
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : '加载失败')
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [url, tick])

  const reload = useCallback(() => setTick((value) => value + 1), [])
  return { data, error, loading, reload, setData }
}

export type Theme = 'night' | 'day'

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'day' ? 'day' : 'night',
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.ShanheFiles?.setNight(theme === 'night')
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'day' ? '#ffffff' : '#161b23')
    try {
      localStorage.setItem('shanhe-notes-theme', theme)
    } catch {
      // Storage may be unavailable in private browsing.
    }
  }, [theme])

  return [theme, () => setTheme((value) => (value === 'night' ? 'day' : 'night'))]
}
