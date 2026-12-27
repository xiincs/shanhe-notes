import type { Note, NoteInput } from './data'
import { setDocumentImages } from './Markdown'

const host = window.chrome!.webview!
type LocalFile = { name: string; folder: string }
type Response = {
  error?: string
  cancelled?: boolean
  names: string[]
  directories: string[]
  folders: string[]
  files: LocalFile[]
  hasParent: boolean
  selected: number
  folder: string
  name?: string
  content: string
  body: string
  imageToken: string
  imagePath: string
}

// The native file session has one active document. Serialize requests so a
// background search cannot consume the response to an edit or a file switch.
let queue = Promise.resolve()
function request(command: string) {
  const result = queue.then(() => new Promise<Response>((resolve, reject) => {
    function receive({ data }: MessageEvent<Response>) {
      if (!data || 'maximized' in data || 'requestClose' in data) return
      host.removeEventListener('message', receive)
      if (data.error || (data.cancelled && command !== 'pick')) reject(new Error(data.error || '已取消切换文件'))
      else resolve(data)
    }
    host.addEventListener('message', receive)
    try {
      host.postMessage(`local:${command}`)
    } catch (error) {
      host.removeEventListener('message', receive)
      reject(error)
    }
  }))
  queue = result.then(() => {}, () => {})
  return result
}

let token = ''
let active = 0
let entries: Note[] = []
const bodies = new Map<number, string>()

async function load(command: string) {
  const doc = await request(command)
  token = doc.imageToken
  setDocumentImages(token)
  return doc
}

export type LocalDirectory = Pick<Response, 'folder' | 'directories' | 'folders' | 'hasParent'> & { selected: number }
let directory: LocalDirectory
// Keep old history and search results from resolving to a different file.
let offset = 0
function applyListing(listing: Response) {
  offset += entries.length
  active = 0
  token = ''
  setDocumentImages(token)
  bodies.clear()
  const files = listing.files ?? (listing.names ?? []).map(name => ({ name, folder: '' }))
  const index = listing.selected >= 0 ? listing.selected : files.length ? 0 : -1
  const selected = index < 0 ? 0 : offset + index + 1
  const { folder, directories, hasParent } = listing
  directory = {
    folder, directories, folders: listing.folders ?? listing.directories ?? [], hasParent, selected,
  }
  const now = new Date().toISOString()
  entries = files.map((file, i) => ({
    id: offset + i + 1, title: file.name.replace(/\.(md|markdown)$/i, ''), summary: '', tags: [],
    notebook: file.folder ?? '', local: true, visibility: 'private', pinned: false,
    createdAt: now, updatedAt: now,
  }))
}

export async function changeDirectory(command: 'pick' | 'parent' | `child:${number}`) {
  const listing = await request(command)
  if (listing.cancelled) return
  applyListing(listing)
  return { notes: entries, total: entries.length, directory }
}

let ready: Promise<void> | undefined
export async function folderApi(path: string, init: RequestInit) {
  await (ready ??= request('start').then(applyListing))
  const url = new URL(path, location.origin)
  if (url.pathname === '/api/v1/me')
    return { signedIn: true, owner: true, notebooks: true, local: true, profile: { displayName: '本地文件' } }
  if (url.pathname === '/api/v1/notes') {
    const q = url.searchParams.get('q')?.toLowerCase()
    if (q) {
      const source = entries
      for (const note of source) {
        if (source !== entries || init.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
        if (!bodies.has(note.id)) bodies.set(note.id, (await request('read:' + (note.id - offset - 1))).body)
      }
    }
    const notes = entries.filter(n => !q || (n.title + '\n' + bodies.get(n.id)).toLowerCase().includes(q))
    return { notes, total: notes.length, directory }
  }
  const match = /^\/api\/v1\/(admin\/)?notes\/(\d+)$/.exec(url.pathname)
  const entry = entries.find(n => n.id === Number(match?.[2]))
  if (!entry) throw new Error('当前目录中没有此文件')
  if (init.method === 'PUT' && match?.[1] && active === entry.id) {
    const input: NoteInput = JSON.parse(String(init.body))
    await request('save:' + input.body)
    bodies.set(entry.id, input.body)
    entry.updatedAt = new Date().toISOString()
  } else if (!init.method || init.method === 'GET') {
    if (url.searchParams.has('raw') && active !== entry.id) {
      const doc = await load('select:' + (entry.id - offset - 1))
      active = entry.id
      bodies.set(active, doc.content)
    } else if (!bodies.has(entry.id)) {
      bodies.set(entry.id, (await request('read:' + (entry.id - offset - 1))).body)
    }
  } else throw new Error('此操作仅适用于笔记库')
  return { ...entry, body: bodies.get(entry.id), backlinks: [] }
}

export async function storeAsset(file: File) {
  if (!file.size || file.size > 24 * 1024 * 1024) throw new Error('请选择 24 MB 以内的图片')
  const key = token
  const encoded = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
  return (await request(`image:${key}:${file.type}:${encoded}`)).imagePath
}
