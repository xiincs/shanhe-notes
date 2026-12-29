import { ApiError, type Note, type Profile } from './data'
import { readMedia, request, transaction, unusedNoteId } from './device'
import { cloud } from './mode'
import { images } from './transfer'

export const site = import.meta.env.VITE_NOTES_SITE || location.origin
export const sessionKey = 'shanhe:session'

export interface Replica extends Note {
  remote?: number
  version?: string
  pending?: boolean
  deleted?: boolean
  titleKey?: string
}

let lastSnapshot = ''
let receivedRevision = ''
const profileKey = 'shanhe:profile'
export type DeviceProfile = Profile & { cardNumber?: string }
export function cachedProfile(): DeviceProfile | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(profileKey) || 'null')
    return value && typeof value === 'object' ? (value as DeviceProfile) : undefined
  } catch {
    return undefined
  }
}
export async function fetchProfile(): Promise<DeviceProfile | undefined> {
  const { profile, cardNumber } = await remote<{ profile?: Profile; cardNumber?: string }>('me', {}, 6000)
  if (profile || cardNumber) {
    const current = { ...profile, cardNumber }
    localStorage.setItem(profileKey, JSON.stringify(current))
    return current
  }
  return undefined
}
const direct = import.meta.env.VITE_NOTES_DIRECT || ''
let retryDirectAt = 0
let verifiedUntil = 0

async function deviceFetch(path: string, options: RequestInit): Promise<Response> {
  const endpoint = '/api/v1/device/' + path
  const fallback = () => fetch(site + endpoint, options)
  if (!direct || location.origin !== 'https://shanhe.local' || Date.now() < retryDirectAt) return fallback()

  const read = !options.method || options.method === 'GET'
  const unavailable = () => {
    retryDirectAt = Date.now() + 60000
    verifiedUntil = 0
  }
  // Check connectivity before sending a write whose outcome could be ambiguous.
  if (!read && Date.now() >= verifiedUntil) {
    try {
      const probe = await fetch(direct + '/api/v1/device/me', {
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(2000),
      })
      if (probe.status !== 401) throw new Error('设备接口不可用')
    } catch {
      unavailable()
      return fallback()
    }
  }

  let response: Response
  try {
    response = await fetch(direct + endpoint, {
      ...options,
      signal: read ? AbortSignal.any([options.signal!, AbortSignal.timeout(3000)]) : options.signal,
    })
  } catch (error) {
    unavailable()
    if (!read || options.signal?.aborted) throw error
    return fallback()
  }
  if (response.status >= 500 || response.status === 408) {
    unavailable()
    if (read) return fallback()
  } else {
    verifiedUntil = Date.now() + 15000
  }
  return response
}

export async function remote<T>(path: string, init: RequestInit = {}, limit = 45000): Promise<T> {
  const headers = new Headers(init.headers)
  const key = localStorage.getItem(sessionKey)
  if (key && path !== 'exchange') headers.set('Authorization', 'Bearer ' + key)
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), limit)
  try {
    const response = await deviceFetch(path, {
      ...init,
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal,
    })
    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      throw new ApiError(response.status, data.error || '同步服务暂不可用')
    }
    if (response.status === 204) return undefined as T
    if (path.startsWith('snapshot')) receivedRevision = response.headers.get('X-Notes-Revision') || ''
    return (await (path.startsWith('media/') ? response.blob() : response.json())) as T
  } finally {
    clearTimeout(timer)
  }
}

export async function connect(code: string) {
  const result = await remote<{ session: string }>('exchange', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() }),
  })
  if (!result.session) throw new Error('登录失败')
  localStorage.setItem(sessionKey, result.session)
  localStorage.removeItem('shanhe:library')
  localStorage.removeItem(profileKey)
  location.replace('/index.html')
}

const keyOf = (title: string) => title.trim().toLowerCase()
const revision = (previous = '') =>
  new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString()
const rows = () => transaction('notes', false, (store) => request<Replica[]>(store.getAll()))

async function cacheImage(path: string) {
  if (!/^\/media\/[\w-]{16,32}\.(jpg|png|webp|gif|svg)$/.test(path) || (await readMedia(path))) return path
  const blob = await remote<Blob>(path.slice(1))
  if (!blob.type.startsWith('image/')) throw new Error('图片下载失败')
  await transaction('media', true, (store) => request(store.put(blob, path)))
  return path
}

async function sendImage(path: string) {
  if (!/^\/media\/local_[a-f0-9]{32}\.(jpg|png|webp|gif|svg)$/.test(path)) return path
  const alias = await transaction('media', false, (store) =>
    request<string | undefined>(store.get('alias:' + path)),
  )
  if (alias) return alias
  const blob = await readMedia(path)
  if (!blob) throw new Error('未找到本机图片')
  const form = new FormData()
  form.append('file', blob, path.slice(7))
  const { url } = await remote<{ url: string }>('admin/media', { method: 'POST', body: form })
  await transaction('media', true, async (store) => {
    await request(store.put(blob, url))
    await request(store.put(url, 'alias:' + path))
  })
  return url
}

function replica(n: Note, localId: number, previous?: string): Replica {
  const { id, ...fields } = n
  return {
    ...fields,
    id: localId,
    body: n.body || '',
    titleKey: keyOf(n.title),
    remote: id,
    version: n.updatedAt,
    updatedAt: revision(previous),
  }
}

// Apply a complete owner snapshot in one transaction. Release title keys first so
// two renames can swap titles without briefly violating the unique index.
async function pull() {
  const snapshot = await remote<Note[] | undefined>('snapshot?revision=' + lastSnapshot)
  if (snapshot === undefined && lastSnapshot) return { changed: false, conflicts: 0, missing: false }
  if (!Array.isArray(snapshot)) throw new Error('同步响应无效')
  const byId = new Map(snapshot.map((n) => [n.id, n]))
  let missing = false
  for (const note of snapshot)
    await images(note.body || '', async (path) => {
      try {
        return await cacheImage(path)
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          missing = true
          return path
        }
        throw e
      }
    })
  const result = await transaction('notes', true, async (store) => {
    const local = await request<Replica[]>(store.getAll())
    const names = new Set(snapshot.map((n) => keyOf(n.title)))
    const keep = new Set<number>()
    let conflicts = 0
    let changed = false
    for (const n of local) {
      const other = n.remote ? byId.get(n.remote) : undefined
      if (other && !n.deleted && !!other.shared !== !!n.shared) {
        n.shared = other.shared
        await request(store.put(n))
        changed = true
      }
      if (n.deleted) {
        if (!other || other.updatedAt !== n.version) {
          await request(store.delete(n.id))
          if (other) {
            changed = true
            window.dispatchEvent(new Event('shanhe-delete-conflict'))
          }
        } else keep.add(other.id)
        continue
      }
      if (!n.pending) {
        if (other && other.updatedAt === n.version) {
          keep.add(other.id)
        } else {
          changed = true
          await request(store.delete(n.id))
        }
        continue
      }
      if (other && other.updatedAt === n.version) {
        keep.add(other.id)
        names.delete(keyOf(other.title))
      }
    }
    for (const n of local.filter((row) => row.pending && !row.deleted)) {
      const other = n.remote ? byId.get(n.remote) : undefined
      const stale = n.remote && (!other || other.updatedAt !== n.version)
      if (stale || names.has(keyOf(n.title))) {
        const suffix = ' · 冲突副本 ' + crypto.randomUUID().slice(0, 8)
        n.title = [...n.title].slice(0, 120 - suffix.length).join('') + suffix
        n.visibility = 'private'
        n.shared = false
        n.remote = undefined
        n.version = undefined
        n.titleKey = keyOf(n.title)
        n.updatedAt = revision(n.updatedAt)
        await request(store.put(n))
        conflicts++
        changed = true
      }
      names.add(keyOf(n.title))
    }
    for (const n of snapshot) {
      if (keep.has(n.id)) continue
      const prior = local.find((row) => row.remote === n.id && !row.pending)
      const row = replica(n, prior?.id ?? await unusedNoteId(store), prior?.updatedAt)
      await request(prior ? store.put(row) : store.add(row))
      changed = true
    }
    return { changed, conflicts, missing }
  })
  lastSnapshot = missing ? '' : receivedRevision
  return result
}

async function push(n: Replica) {
  if (!n.remote && n.deleted) {
    await transaction('notes', true, (store) => request(store.delete(n.id)))
    return
  }
  const path = 'admin/notes' + (n.remote ? '/' + n.remote : '')
  const headers = new Headers()
  if (n.version) headers.set('If-Match', JSON.stringify(n.version))
  if (n.deleted) {
    await remote(path, { method: 'DELETE', headers })
    await transaction('notes', true, (store) => request(store.delete(n.id)))
    return
  }
  const { notebook, title, tags, visibility, pinned } = n
  const body = await images(n.body || '', sendImage)
  const saved = await remote<Note>(path, {
    method: n.remote ? 'PUT' : 'POST',
    headers,
    body: JSON.stringify({ notebook, title, tags, visibility, pinned, body }),
  })
  // A keystroke or delete during HTTP must stay queued against the new revision.
  await transaction('notes', true, async (store) => {
    const current = await request<Replica | undefined>(store.get(n.id))
    if (!current) return
    if (current.updatedAt !== n.updatedAt || current.deleted) {
      await request(store.put({ ...current, remote: saved.id, version: saved.updatedAt }))
    } else {
      const clean = replica(saved, n.id, n.updatedAt)
      if (body === n.body && n.title === saved.title && n.body === (saved.body || ''))
        clean.updatedAt = n.updatedAt
      await request(store.put(clean))
    }
  })
}

export let syncStatus = '等待同步'
function report(status: string) {
  syncStatus = status
  window.dispatchEvent(new Event('shanhe-status'))
}

let timer: number | undefined
let running: Promise<void> | undefined
export function queueSync() {
  if (!cloud) return
  report('已存本机 · 待同步')
  clearTimeout(timer)
  timer = window.setTimeout(() => void sync(), 1400)
}

async function round() {
  if (!navigator.onLine) {
    report('离线 · 已存本机')
    return
  }
  report('同步中…')
  try {
    const { changed, conflicts, missing } = await pull()
    if (changed) window.dispatchEvent(new Event('shanhe-pull'))
    let failure: unknown
    const pending = (await rows())
      .filter((n) => n.pending)
      .sort((a, b) => Number(!!b.deleted) - Number(!!a.deleted))
    for (const n of pending) {
      try {
        await push(n)
      } catch (e) {
        if (!(e instanceof ApiError) || [401, 403].includes(e.status)) throw e
        failure = e
      }
    }
    if (pending.length) lastSnapshot = ''
    if (pending.length) window.dispatchEvent(new Event('shanhe-pull'))
    if (failure) {
      lastSnapshot = ''
      throw failure
    }
    if (conflicts) window.dispatchEvent(new Event('shanhe-conflict'))
    if ((await rows()).some((n) => n.pending)) queueSync()
    else report(missing ? '笔记已同步 · 部分图片缺失' : '已同步')
  } catch (e) {
    if (e instanceof ApiError)
      report([401, 403].includes(e.status) ? '登录失效 · 请重新授权' : '待同步 · ' + e.message)
    else report('已存本机 · 等待联网重试')
  }
}

export function sync() {
  if (!cloud) return Promise.resolve()
  if (!running) {
    const task = navigator.locks ? navigator.locks.request<void>('shanhe-owner-sync', round) : round()
    running = task.finally(() => {
      running = undefined
    })
  }
  return running
}

export async function logoutDevice() {
  await sync()
  if ((await rows()).some((n) => n.pending)) throw new Error('仍有未同步修改，请联网同步后再退出')
  try {
    await remote('logout', { method: 'POST' })
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) throw e
  }
  localStorage.removeItem(sessionKey)
  localStorage.removeItem('shanhe:library')
  localStorage.removeItem(profileKey)
  location.replace('/index.html')
}
