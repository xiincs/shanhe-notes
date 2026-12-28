import type { Note } from './data'
import { Ink } from './Ink'

export function statusLabel(note: Note) {
  const scope = note.local ? '本地文件' : note.visibility === 'public' ? '公开' : '私密'
  return scope + (note.shared ? ' · 已分享' : '')
}

export function NoteIcon({ note }: { note: Note }) {
  const icon = note.local ? 'md' : note.visibility === 'public' ? 'globe' : 'lock'
  return (
    <i className={'note-visibility ' + icon} title={statusLabel(note)} aria-hidden="true">
      <Ink name={icon} size={15} />
    </i>
  )
}

export function NoteFlags({ note }: { note: Note }) {
  if (!note.pinned && !note.shared) return null
  return (
    <i className="note-flags" aria-hidden="true">
      {note.shared && <i title="已分享" className="shared-flag"><Ink name="link" size={14} /></i>}
      {note.pinned && <i title="已收藏" className="pinned-flag"><Ink name="star" size={12} fill="currentColor" /></i>}
    </i>
  )
}
