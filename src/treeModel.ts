import { ApiError, api, type Note, type NoteInput, type Session } from './data'
import { inbox, labels, parentOf, prefix, rebase, validPath, volume, within } from './Volumes'

// Folders are identified by their full path; note ids stay stable across moves.
export type TreeKey = string | number
export type TreeChange =
  | { kind: 'move'; key: TreeKey; path: string }
  | { kind: 'rename' | 'duplicate'; key: number; title: string }
  | { kind: 'star'; key: number }

export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const joinPath = (parent: string, name: string) => parent ? parent + '/' + name : name

export function moveError(key: TreeKey, path: string, paths: string[], max: number) {
  if (typeof key === 'string') {
    if (key === inbox) return '收件箱不能移动或重命名'
    if (within(path, key)) return '不能移动到自身或子笔记本'
    if (paths.includes(path)) return '目标位置已有同名笔记本'
    if (paths.some(p => within(p, key) && !validPath(rebase(p, key, path), max)))
      return `移动后路径无效，含子笔记本最多 5 层、共 ${max} 字`
  }
  return validPath(path, max) ? '' : `笔记本路径无效，最多 5 层、共 ${max} 字`
}

export function buildTree(paths: string[], notes: Note[], order: TreeKey[]) {
  const rank = new Map(order.map((key, i) => [key, i]))
  const branches = new Map<string, { folders: string[]; leaves: number[]; count: number }>()
  for (const path of ['', ...paths]) branches.set(path, { folders: [], leaves: [], count: 0 })
  const byId = new Map(notes.map(n => [n.id, n]))
  for (const path of paths) branches.get(parentOf(path))!.folders.push(path)
  for (const note of notes) {
    const path = volume(note)
    branches.get(path)!.leaves.push(note.id)
    for (let p = path; p; p = parentOf(p)) branches.get(p)!.count++
  }
  const compare = (a: TreeKey, b: TreeKey) => (rank.get(a) ?? order.length) - (rank.get(b) ?? order.length)
  if (order.length) {
    for (const { folders, leaves } of branches.values()) {
      folders.sort(compare)
      leaves.sort(compare)
    }
  }
  return { branches, byId }
}

export function notePayload(note: Pick<NoteInput, 'title' | 'body' | 'tags' | 'pinned' | 'visibility'>, path: string, notebooks?: boolean): NoteInput {
  return {
    title: note.title.trim(), body: note.body, visibility: note.visibility, pinned: note.pinned,
    notebook: notebooks ? path : undefined,
    tags: notebooks ? note.tags : [prefix + path, ...note.tags],
  }
}

export async function saveTreeChange(change: TreeChange, targets: Note[], session: Session): Promise<Note[]> {
  if (!targets.length) return []
  if (change.kind === 'move' && session.batchMove) {
    const { key, path } = change
    const moves = targets.map(n => ({
      id: n.id, updatedAt: n.updatedAt,
      notebook: typeof key === 'string' ? rebase(volume(n), key, path) : path,
    }))
    const result = await api<{ notes: Note[] }>('/api/v1/admin/notes/move', {
      method: 'POST', body: JSON.stringify({ moves }),
    })
    return result.notes
  }
  if (targets.length > 1) throw new Error('请先升级笔记服务，再整体移动多篇笔记')
  // The list omits bodies and the reading API rewrites wiki links. Only send
  // the stored source, never an unrelated editor buffer or unpublished changes.
  const [{ id, updatedAt }] = targets
  const raw = await api<Note>(`/api/v1/notes/${id}?raw=1`)
  if (raw.updatedAt !== updatedAt) throw new ApiError(412, '笔记已更新，请重试')
  const path = change.kind !== 'move' ? volume(raw) : typeof change.key === 'number'
    ? change.path : rebase(volume(raw), change.key, change.path)
  const input = notePayload({ ...raw, body: raw.body ?? '', tags: labels(raw.tags) }, path, session.notebooks)
  if (change.kind === 'rename') input.title = change.title
  if (change.kind === 'star') input.pinned = !raw.pinned
  if (change.kind === 'duplicate') {
    input.visibility = 'private'
    input.pinned = false
    input.title = change.title
    return [await api<Note>('/api/v1/admin/notes', { method: 'POST', body: JSON.stringify(input) })]
  }
  return [await api<Note>(`/api/v1/admin/notes/${id}`, {
    method: 'PUT', headers: { 'If-Match': JSON.stringify(updatedAt) }, body: JSON.stringify(input),
  })]
}
