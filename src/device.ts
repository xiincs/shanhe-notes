import { ApiError, randomNoteId, type Session, type NoteInput, type NotebookMove } from './data'
import { validPath } from './Volumes'
import { cloud } from './mode'
import { cachedProfile, fetchProfile, queueSync, remote, sync, type DeviceProfile, type Replica } from './sync'
import sample from './sample.json'
import { svgType } from './image'

let connection: Promise<IDBDatabase> | undefined
function db() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(cloud ? 'shanhe-owner-library' : 'shanhe-local-library', 1)
    open.onerror = () => {
      connection = undefined
      reject(new Error('无法打开本机笔记库'))
    }
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('notes', { keyPath: 'id' })
      store.createIndex('titleKey', 'titleKey', { unique: true })
      open.result.createObjectStore('media')
      if (cloud) return
      const now = new Date().toISOString()
      store.add({
        ...sample,
        id: randomNoteId(),
        createdAt: now,
        updatedAt: now,
        titleKey: sample.title.toLowerCase(),
        visibility: 'private',
        pinned: true,
        summary: sample.body.slice(0, 80),
      })
    }
    open.onsuccess = () => resolve(open.result)
  }))
}

export function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

// Allocate and insert within the same read-write transaction.
export async function unusedNoteId(store: IDBObjectStore) {
  for (;;) {
    const id = randomNoteId()
    if (await request(store.getKey(id)) === undefined) return id
  }
}

export async function transaction<T>(
  name: string,
  write: boolean,
  run: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const tx = (await db()).transaction(name, write ? 'readwrite' : 'readonly')
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本机存储已中止'))
  })
  try {
    const [result] = await Promise.all([run(tx.objectStore(name)), done])
    return result
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* already finished */
    }
    if (error instanceof DOMException && error.name === 'ConstraintError')
      throw new ApiError(409, '已有同名笔记，请更换标题')
    if (error instanceof DOMException && error.name === 'QuotaExceededError')
      throw new Error('本机空间不足，请导出并清理空间')
    throw error
  }
}

export function readMedia(path: string): Promise<Blob | undefined> {
  return transaction('media', false, (store) => request(store.get(path)))
}

function nextRevision(previous?: string) {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString()
}

async function moveNotes(moves: NotebookMove[]) {
  if (!moves.length || new Set(moves.map(m => m.id)).size !== moves.length)
    throw new ApiError(400, '移动列表无效')
  const notes = await transaction('notes', true, async (store) => {
    const rows: Replica[] = []
    for (const move of moves) {
      const notebook = validPath(move.notebook)
      if (!notebook) throw new ApiError(400, '请检查笔记本路径')
      const note = await request<Replica | undefined>(store.get(move.id))
      if (!note || note.deleted) throw new ApiError(404, '笔记已被移除')
      if (note.updatedAt !== move.updatedAt) throw new ApiError(412, '笔记已在另一个窗口修改，请重试')
      rows.push({ ...note, notebook, updatedAt: nextRevision(note.updatedAt), ...(cloud && { pending: true }) })
    }
    for (const row of rows) await request(store.put(row))
    return rows.map(({ body, ...note }) => note)
  })
  if (cloud) queueSync()
  return { notes }
}

export function deviceSession(profile: DeviceProfile | undefined = cloud ? cachedProfile() : undefined): Session {
  return {
    owner: true,
    signedIn: true,
    notebooks: true,
    batchMove: true,
    cardNumber: profile?.cardNumber,
    profile: profile ?? { displayName: cloud ? '站长笔记库' : '本机笔记库' },
  }
}

export async function deviceApi(path: string, init: RequestInit): Promise<unknown> {
  const url = new URL(path, location.origin)
  const method = init.method || 'GET'
  const route = url.pathname
  if (route === '/api/v1/me') {
    const fresh = cloud && navigator.onLine ? await fetchProfile().catch(() => undefined) : undefined
    return deviceSession(fresh)
  }
  if (route === '/api/v1/admin/notes/move' && method === 'POST')
    return moveNotes(JSON.parse(String(init.body)).moves)
  const share = route.match(/^\/api\/v1\/admin\/notes\/(\d+)\/share$/)
  if (cloud && share) {
    const id = Number(share[1])
    const read = () => transaction('notes', false, store => request<Replica | undefined>(store.get(id)))
    let local = await read()
    if (local?.pending && method !== 'DELETE') {
      await sync()
      local = await read()
    }
    if (!local?.remote || local.deleted || (method === 'PUT' && local.pending))
      throw new Error('请等待当前笔记同步完成后再分享')
    const result = await remote<{ active: boolean } | undefined>('admin/notes/' + local.remote + '/share', init)
    await transaction('notes', true, async store => {
      const row = await request<Replica | undefined>(store.get(id))
      if (row && row.remote === local.remote && !!row.shared !== !!result?.active)
        await request(store.put({ ...row, shared: !!result?.active }))
    })
    return result
  }
  if (route === '/api/v1/admin/media' && method === 'POST') {
    const file = init.body instanceof FormData ? init.body.get('file') : null
    if (!(file instanceof File) || !['image/jpeg', 'image/png', 'image/webp', 'image/gif', svgType].includes(file.type))
      throw new Error('无法保存图片')
    const name =
      '/media/' +
      (cloud ? 'local_' : '') +
      crypto.randomUUID().replaceAll('-', '') +
      '.' +
      (file.type === svgType ? 'svg' : file.type.slice(6).replace('jpeg', 'jpg'))
    await transaction('media', true, (store) => request(store.add(file, name)))
    return { url: name }
  }
  const match = route.match(/^\/api\/v1\/(admin\/)?notes(?:\/(\d+))?$/)
  if (!match) throw new Error('本机模式不支持该操作')
  const id = Number(match[2]) || 0
  if (method === 'GET') {
    return transaction('notes', false, async (store) => {
      if (id && url.searchParams.get('raw')) {
        const note = await request(store.get(id))
        if (!note || (note as Replica).deleted) throw new ApiError(404, '笔记不存在')
        return note
      }
      const all = (await request<Replica[]>(store.getAll())).filter((n) => !n.deleted)
      if (id) {
        const note = all.find((n) => n.id === id)
        if (!note || (note as Replica).deleted) throw new ApiError(404, '笔记不存在')
        const backlinks = all
          .filter(
            (n) =>
              n.id !== id &&
              [...(n.body || '').matchAll(/\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g)].some(
                (m) => m[1].trim().toLowerCase() === note.title.toLowerCase(),
              ),
          )
          .map(({ id, title }) => ({ id, title }))
        return { ...note, backlinks }
      }
      const terms = (url.searchParams.get('q') || '').toLowerCase().split(/\s+/).filter(Boolean)
      const notes = all
        .filter((n) => {
          if (!terms.length) return true
          const text = [n.title, n.notebook, n.body, ...n.tags].join(' ').toLowerCase()
          return terms.every((word) => text.includes(word))
        })
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
        .map(({ body, ...n }) => n)
      return { notes, total: notes.length }
    })
  }
  if (!match[1] || !(id ? ['DELETE', 'PUT'] : ['POST']).includes(method)) throw new Error('未知操作')
  return transaction('notes', true, async (store) => {
    const original: Replica | undefined = id ? await request(store.get(id)) : undefined
    if (id && (!original || original.deleted)) throw new ApiError(404, '笔记已被移除')
    if (original && new Headers(init.headers).get('If-Match') !== JSON.stringify(original.updatedAt))
      throw new ApiError(412, '此笔记已在另一个窗口修改')
    if (method === 'DELETE') {
      if (cloud && original) {
        await request(store.put({ ...original, deleted: true, pending: true, titleKey: undefined }))
      } else await request(store.delete(id))
      return
    }
    const input: NoteInput = JSON.parse(String(init.body))
    if (cloud && new Blob([input.body]).size > 400000)
      throw new Error('站长库每篇正文最多 400,000 字节，请分篇保存')
    if (!input.title.trim() || Array.from(input.title).length > 120) throw new Error('标题须为 1 到 120 字')
    if (input.tags.length > 12 || input.tags.some((t) => [...t].length > 24))
      throw new Error('最多 12 个标签，每个不超过 24 字')
    if (input.notebook && !validPath(input.notebook)) throw new Error('请检查笔记本路径')
    const updatedAt = nextRevision(original?.updatedAt)
    const row = {
      ...input,
      id: id || await unusedNoteId(store),
      visibility: cloud ? input.visibility : 'private',
      ...(cloud && { remote: original?.remote, version: original?.version, shared: original?.shared, pending: true }),
      titleKey: input.title.trim().toLowerCase(),
      createdAt: original?.createdAt || updatedAt,
      updatedAt,
      summary: input.body
        .replace(/!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140),
    }
    await request(id ? store.put(row) : store.add(row))
    return row
  }).then((result) => {
    if (cloud) queueSync()
    return result
  })
}
