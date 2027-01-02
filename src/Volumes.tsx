import { useState } from 'react'
import { Ink, type Glyph } from './Ink'
import { dateLabel, type Note } from './data'
import { NoteFlags, NoteIcon, statusLabel } from './NoteStatus'

export type Place = { kind: 'workbench' | 'all' | 'recent' | 'star' | 'tags' | 'volume' | 'trash'; value?: string }
export const sections: { kind: Place['kind']; icon: Glyph; label: string }[] = [
  { kind: 'workbench', icon: 'workbench', label: '工作台' },
  { kind: 'all', icon: 'library', label: '全部笔记' },
  { kind: 'recent', icon: 'recent', label: '最近编辑' },
  { kind: 'star', icon: 'star', label: '收藏' },
  { kind: 'tags', icon: 'tags', label: '标签' },
  { kind: 'trash', icon: 'trash', label: '回收站' },
]
export const inbox = '收件箱'
export const prefix = '册：'
export const labels = (tags: string[]) => tags.filter((t) => !t.startsWith(prefix))
// Older notes without a path retain their original tags. A move always wins.
export function volume(n: Pick<Note, 'tags' | 'notebook' | 'local'>) {
  if (n.local) return n.notebook ?? ''
  if (n.notebook) return n.notebook
  const path = n.tags.find((t) => t.startsWith(prefix))?.slice(prefix.length)
  if (path) return path
  if (n.tags.some((t) => ['使用指南', '指南', '方法论'].includes(t)))
    return '知识整理/' + (n.tags.includes('方法论') ? '笔记方法' : '使用指南')
  if (n.tags.includes('设计')) return '设计手记'
  return inbox
}
export function pathsOf(notes: Note[], extras: string[]) {
  const result = new Set<string>()
  for (const path of [...notes.map(volume), ...extras, inbox]) {
    path.split('/').forEach((_, i, a) => result.add(a.slice(0, i + 1).join('/')))
  }
  return [...result].sort((a, b) => (a === b ? 0 : a === inbox ? 1 : b === inbox ? -1 : a.localeCompare(b, 'zh')))
}
export function validPath(input: string, max = 120) {
  const parts = input.split('/').map((v) => v.trim())
  if (
    parts.length > 5 ||
    parts.some((v) => !v || v === '.' || v === '..' || /[#\x00-\x1f]/.test(v)) ||
    Array.from(parts.join('/')).length > max
  )
    return ''
  return parts.join('/')
}
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const within = (path: string, root: string) => path === root || path.startsWith(root + '/')
export const rebase = (path: string, from: string, to: string) =>
  within(path, from) ? to + path.slice(from.length) : path

export type VolumeProps = {
  notes: Note[]
  paths: string[]
  current?: number | null
  place: Place | null
  go: (p: Place) => void
  open: (id: number) => void
  create?: (path: string) => void
}

export function IndexPage({
  notes,
  place,
  go,
  open,
  create,
  paths,
  forgetEmpty,
}: VolumeProps & { place: Place; forgetEmpty: (path: string) => void }) {
  const [filter, setFilter] = useState('')
  const [byTitle, setByTitle] = useState(false)
  const { kind, value } = place
  const visible = notes
    .filter((n) => {
      if (kind === 'star' && !n.pinned) return false
      if (kind === 'volume' && value && !within(volume(n), value)) return false
      if (kind === 'tags' && value && !labels(n.tags).includes(value)) return false
      return [n.title, n.summary, ...n.tags].join(' ').toLowerCase().includes(filter.toLowerCase())
    })
    .sort((a, b) => (byTitle ? a.title.localeCompare(b.title, 'zh') : b.updatedAt.localeCompare(a.updatedAt)))
  const tags = Array.from(new Set(notes.flatMap((n) => labels(n.tags)))).sort()
  const groups =
    kind === 'tags' && !value
      ? tags
      : kind === 'volume'
        ? paths.filter((p) => parentOf(p) === value)
        : []
  const title = value || sections.find((s) => s.kind === kind)?.label
  return (
    <div className="index-scroll">
      <div className="index-page">
        <div className="index-title">
          <h1>{title}</h1>
          <small>{visible.length} 篇</small>
          {create && (
            <button aria-label="在此新建笔记" onClick={() => create(kind === 'volume' && value ? value : inbox)}>
              <Ink name="new" />
              新建笔记
            </button>
          )}
        </div>
        {kind === 'volume' &&
          create &&
          value &&
          value !== inbox &&
          !visible.length &&
          !groups.length &&
          !filter && (
            <button className="remove-empty" onClick={() => forgetEmpty(value)}>
              <Ink name="trash" size={14} /> 移除空笔记本
            </button>
          )}
        {!!groups.length && (
          <div className="groups">
            {groups.map((g) => (
              <button key={g} data-book={kind === 'volume' ? g : undefined} onClick={() => go({ kind, value: g })}>
                <Ink name={kind === 'tags' ? 'tags' : 'folder'} size={15} />
                {g.split('/').at(-1)}
                <small>
                  {
                    notes.filter((n) =>
                      kind === 'tags'
                        ? labels(n.tags).includes(g)
                        : within(volume(n), g),
                    ).length
                  }
                </small>
              </button>
            ))}
          </div>
        )}
        <div className="index-options">
          <Ink name="find" size={15} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="在此处筛选…"
            aria-label="筛选笔记"
          />
          <button onClick={() => setByTitle(!byTitle)}>{byTitle ? '标题顺序' : '更新时间'} ↕</button>
        </div>
        {visible.map((n, i) => {
          const day = dateLabel(n.updatedAt, true)
          return (
            <div key={n.id}>
              {kind === 'recent' && !byTitle && (!i || dateLabel(visible[i - 1].updatedAt, true) !== day) && (
                <h3>{day}</h3>
              )}
              <button className="index-row" data-note-id={n.id} aria-description={statusLabel(n)} onClick={() => open(n.id)}>
                <NoteIcon note={n} />
                <span>
                  <strong>{n.title}</strong>
                  <small>{n.summary || '暂无正文'}</small>
                </span>
                <NoteFlags note={n} />
                <span>{volume(n).replaceAll('/', ' / ')}</span>
                <time>{dateLabel(n.updatedAt)}</time>
              </button>
            </div>
          )
        })}
        {!visible.length && (
          <p className="quiet">
            {filter
              ? '未找到匹配的笔记'
              : kind === 'star'
                ? '点亮笔记右上角的星标，就能在这里找到它。'
                : '这里还没有笔记。'}
          </p>
        )}
      </div>
    </div>
  )
}
