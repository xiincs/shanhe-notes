import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Ink } from './Ink'
import { storageKey } from './mode'
import { within } from './Volumes'
import type { Note } from './data'
import { basename, buildTree, type TreeKey } from './treeModel'
import { rowKey } from './useTreeDrag'
import './tree.css'

type Props = {
  unsaved: ReadonlySet<number>
  notes: Note[]
  paths: string[]
  current?: number | null
  folder: string
  fileAction: (command: 'trash-file' | 'restore-file' | 'undo-save') => void
  canUndo: boolean
  canRestore: boolean
  hasParent: boolean
  busy: boolean
  open: (id: number) => void
  parent: () => void
  refresh: () => void
}

type Layout = { folder: string; closed: string[] }
function readLayout(folder: string): Layout {
  try {
    const layout = JSON.parse(localStorage.getItem(storageKey('tree')) || 'null')
    if (layout?.folder === folder && Array.isArray(layout.closed)) return layout
  } catch {}
  return { folder, closed: [] }
}

const rowButtons = '.branch-open,.leaf'
function folderName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path
}

// File commands run through the native host against the current directory listing.
export default function LocalTree({ notes, paths, current, unsaved, folder, hasParent, fileAction, canUndo, canRestore, busy, open, parent, refresh }: Props) {
  // The native listing allocates new ids on every scan.
  function fileKey(id: number | string) {
    if (typeof id === 'string') return 'dir:' + id
    const note = notes.find(n => n.id === id)
    return note ? (note.notebook ?? '') + '/' + note.title : ''
  }
  const [hidden, setHidden] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey('hidden:LocalTree') + ':' + folder) || '[]') } catch { return [] }
  })
  const [showHidden, setShowHidden] = useState(false)
  function toggleHidden(id: number | string) {
    const next = hidden.includes(fileKey(id)) ? hidden.filter(key => key !== fileKey(id)) : [...hidden,fileKey(id)]
    localStorage.setItem(storageKey('hidden:LocalTree') + ':' + folder, JSON.stringify(next))
    setHidden(next)
  }
  const root = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>(() => readLayout(folder))
  const { branches, byId } = useMemo(() => buildTree(paths, notes, []), [paths, notes])
  const closed = useMemo(() => new Set(layout.closed), [layout.closed])
  const active = current ? byId.get(current) : undefined

  useEffect(() => {
    try {
      localStorage.setItem(storageKey('tree'), JSON.stringify(layout))
    } catch {}
  }, [layout])

  useEffect(() => {
    if (!active) return
    const path = active.notebook ?? ''
    setLayout(prev => {
      const next = prev.closed.filter(p => !within(path, p))
      return next.length === prev.closed.length ? prev : { ...prev, closed: next }
    })
  }, [active])

  function toggle(path: string) {
    setLayout(prev => ({ ...prev, closed: prev.closed.includes(path)
      ? prev.closed.filter(p => p !== path) : [...prev.closed, path] }))
  }
  function focusRow(key: TreeKey) {
    const selector = typeof key === 'number' ? `[data-note-id="${key}"] .leaf` : `[data-book="${CSS.escape(key)}"] .branch-open`
    root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
  }
  function parentOf(key: TreeKey) {
    return typeof key === 'string' ? key.slice(0, Math.max(0, key.lastIndexOf('/'))) : byId.get(key)?.notebook ?? ''
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    const key = rowKey(e.target as HTMLElement)
    if (key === undefined) return
    e.preventDefault()
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>(rowButtons)].filter(b => !b.closest('[inert]'))
    const pos = buttons.findIndex(b => rowKey(b) === key)
    if (e.key === 'ArrowLeft') {
      if (typeof key === 'string' && !closed.has(key)) toggle(key)
      else if (parentOf(key)) focusRow(parentOf(key))
    } else if (e.key === 'ArrowRight') {
      if (typeof key !== 'string') return
      if (closed.has(key)) toggle(key)
      else if (buttons[pos + 1] && parentOf(rowKey(buttons[pos + 1])!) === key) buttons[pos + 1].focus()
    } else {
      const index = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : pos + (e.key === 'ArrowUp' ? -1 : 1)
      buttons[index]?.focus()
    }
  }

  function rows(parentPath: string): React.ReactNode {
    const { folders, leaves } = branches.get(parentPath) ?? { folders: [], leaves: [], count: 0 }
    return <>
      {folders.filter(path => showHidden || !hidden.includes(fileKey(path))).map(path => {
        const name = basename(path)
        const folded = closed.has(path)
        return <div key={'folder:' + path} className="branch">
          <div className="branch-label" data-book={path}>
            <button title={hidden.includes(fileKey(path)) ? '取消隐藏笔记本' : '隐藏笔记本'}
              className="local-hide" onClick={() => toggleHidden(path)}>···</button>
            <button aria-label={(folded ? '展开' : '折叠') + name} aria-expanded={!folded} onClick={() => toggle(path)}>
              <Ink name="disclosure" size={12} />
            </button>
            <button className="branch-open" title={path} onClick={() => toggle(path)}>
              <Ink name="folder" size={16} />
              <span>{name}</span>
            </button>
            <small>{branches.get(path)!.count}</small>
          </div>
          <div className="fold-region" inert={folded} data-fold={folded}>
            <div className="leaves" role="group" aria-label={path}>{rows(path)}</div>
          </div>
        </div>
      })}
      {leaves.filter(id => showHidden || !hidden.includes(fileKey(id))).map(id => {
        const note = byId.get(id)!
        const here = id === current
        return <div className="note-row" key={id} data-hidden={hidden.includes(fileKey(id)) || undefined} data-note-id={id}>
          <button className={'leaf' + (here ? ' here' : '')} aria-current={here ? 'page' : undefined}
            title={note.title} onClick={() => open(id)}>
            <Ink name="md" size={15} />
            <span>{unsaved.has(id) && '*'}{note.title}</span>
          </button>
        </div>
      })}
    </>
  }

  return <>
    <div className="file-tree local-tree" ref={root}>
      <div className="tree-heading">
        <button className="mini" title="上一级" aria-label="上一级" disabled={busy || !hasParent} onClick={parent}>
          <Ink name="up" size={16} />
        </button>
        <span className="local-root" title={folder}>{folderName(folder)}</span>
        <button className="mini" title="重新扫描当前目录" aria-label="重新扫描当前目录" disabled={busy} onClick={refresh}>
          <Ink name="refresh" size={16} />
        </button>
      </div>
      <div className="file-actions">
        {current && <button disabled={busy} onClick={() => fileAction('trash-file')}>移入回收站</button>}
        {canRestore && <button disabled={busy} onClick={() => fileAction('restore-file')}>恢复最近删除</button>}
        {canUndo && <button disabled={busy} onClick={() => fileAction('undo-save')}>撤销上次保存</button>}
      </div>
      <div className="tree-visibility">
        <button onClick={() => setShowHidden(!showHidden)}>{showHidden ? '收起隐藏项' : '显示隐藏项'} ({hidden.length})</button>
        {current && <button onClick={() => toggleHidden(current)}>{hidden.includes(fileKey(current)) ? '取消隐藏' : '隐藏当前'}</button>}
      </div>
      <div className="volumes"  role="group" aria-label="文件树" onKeyDown={onKeyDown}>{rows('')}</div>
      <div className="tree-space" />
    </div>
  </>
}
