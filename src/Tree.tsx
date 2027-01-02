import { useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { Ink, type Glyph } from './Ink'
import { NoteFlags, statusLabel } from './NoteStatus'
import { device, storageKey } from './mode'
import { inbox, parentOf, rebase, volume, within, type VolumeProps } from './Volumes'
import { basename, buildTree, joinPath, moveError, type TreeChange, type TreeKey } from './treeModel'
import { rowKey, useTreeDrag, type Drop } from './useTreeDrag'
import TreeDialog, { type TreePrompt } from './TreeDialog'
import type { MenuItem } from './ContextMenu'
import './tree.css'

export interface TreeHandle {
  menuFor: (target: HTMLElement) => MenuItem[] | undefined
  moveDraft: (path: string) => void
}

type Props = VolumeProps & {
  unsaved: ReadonlySet<number>
  ref: Ref<TreeHandle>
  max: number
  busy: boolean
  recordLayout: (undo: () => void) => void
  undoFile: () => void
  change: (change: TreeChange) => Promise<boolean>
  remove: (key: TreeKey) => void
  fileAt: (path: string, moveDraft: boolean) => void
  importFiles: (files: File[], path: string) => void
  notify: (message: string) => void
  search: () => void
  share?: (id: number) => void
}

type Layout = { closed: string[]; order: TreeKey[] }
function readLayout(): Layout {
  try {
    const layout = JSON.parse(localStorage.getItem(storageKey('tree')) || 'null')
    if (Array.isArray(layout?.closed) && Array.isArray(layout?.order)) return layout
  } catch {}
  return { closed: [], order: [] }
}

const rowButtons = '.branch-open,.leaf'
export default function Tree({ ref, notes, paths, current, unsaved, place, go, open, create, max, busy,
  change, recordLayout, undoFile, remove, fileAt, importFiles, notify, search, share }: Props) {
  const [hidden, setHidden] = useState<TreeKey[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey('hidden:Tree')) || '[]')
      return Array.isArray(saved) ? saved : []
    } catch { return [] }
  })
  const [showHidden, setShowHidden] = useState(false)
  const visibilityLabel = showHidden ? "收起隐藏项" : "显示隐藏项"
  function toggleHidden(id: TreeKey) {
    const next = hidden.includes(id) ? hidden.filter(key => key !== id) : [...hidden, id]
    try { localStorage.setItem(storageKey('hidden:Tree'), JSON.stringify(next)) }
    catch { notify('无法持久保存隐藏配置') }
    setHidden(next)
  }
  const root = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>(() => create ? readLayout() : { closed: [], order: [] })
  const [cut, setCut] = useState<TreeKey>()
  const [prompt, setPrompt] = useState<TreePrompt>()
  const { branches, byId } = useMemo(() => buildTree(paths, notes, layout.order), [paths, notes, layout.order])
  const closed = useMemo(() => new Set(layout.closed), [layout.closed])
  const allClosed = paths.every(path => closed.has(path))
  const active = current && byId.get(current)
  const currentPath = place?.kind === 'volume' ? place.value : !place && active ? volume(active) : undefined
  const exists = (key: TreeKey) => typeof key === 'string' ? branches.has(key) : byId.has(key)
  const parent = (key: TreeKey) => typeof key === 'string' ? parentOf(key) : volume(byId.get(key)!)

  useEffect(() => {
    if (!create) return
    try { localStorage.setItem(storageKey('tree'), JSON.stringify(layout)) } catch {}
  }, [layout])
  useEffect(() => {
    if (currentPath) reveal(currentPath)
  }, [current, currentPath])
  useEffect(() => {
    if (cut !== undefined && !exists(cut)) setCut(undefined)
  }, [cut, branches])

  function reveal(path: string) {
    setLayout(prev => {
      const next = prev.closed.filter(p => !within(path, p))
      return next.length === prev.closed.length ? prev : { ...prev, closed: next }
    })
  }
  function toggle(path: string) {
    setLayout(prev => ({ ...prev, closed: prev.closed.includes(path)
      ? prev.closed.filter(p => p !== path) : [...prev.closed, path] }))
  }
  function toggleAll() {
    setLayout(prev => ({ ...prev, closed: allClosed ? [] : paths }))
  }
  function focusRow(key: TreeKey) {
    const selector = typeof key === 'number' ? `[data-note-id="${key}"] .leaf` : `[data-book="${CSS.escape(key)}"] .branch-open`
    const button = root.current?.querySelector<HTMLElement>(selector)
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
  }
  function locate() {
    if (!active) return
    reveal(volume(active))
    requestAnimationFrame(() => focusRow(active.id))
  }

  function showBook(path = '') { setPrompt({ kind: 'book', initial: path ? path + '/' : '' }) }
  function showRename(key: TreeKey) {
    setPrompt({ kind: 'rename', key, initial: typeof key === 'number' ? byId.get(key)!.title : basename(key) })
  }
  function showMove(key: TreeKey) { setPrompt({ kind: 'move', key, initial: parent(key) }) }
  function duplicate(id: number) {
    const stem = Array.from(byId.get(id)!.title).slice(0, 106).join('') + ' 副本'
    const taken = new Set(notes.map(n => n.title.toLowerCase()))
    let title = stem
    for (let i = 2; taken.has(title.toLowerCase()); i++) title = stem + ' ' + i
    return change({ kind: 'duplicate', key: id, title })
  }

  function canDrop(key: TreeKey, drop: Drop) {
    if (!exists(key) || key === inbox) return false
    if (parent(key) === drop.parent) return drop.side !== 'inside'
    const path = typeof key === 'number' ? drop.parent : joinPath(drop.parent, basename(key))
    return !moveError(key, path, paths, max)
  }
  async function relocate(key: TreeKey, path: string, drop?: Drop) {
    if (!create || busy || !exists(key)) return false
    const folder = typeof key === 'string'
    const moved = folder ? key !== path : parent(key) !== path
    if (moved) {
      const error = moveError(key, path, paths, max)
      if (error) { notify(error); return false }
      if (!await change({ kind: 'move', key, path })) return false
    }
    if (!moved && drop) recordLayout(() => setLayout(layout))
    const dest = folder ? parentOf(path) : path
    const nextKey = folder ? path : key
    const translate = (p: string) => folder ? rebase(p, key, path) : p
    setLayout(prev => {
      let order = prev.order.filter(exists).map(k => typeof k === 'string' ? translate(k) : k)
      if (moved && dest !== parent(key)) order = order.filter(k => k !== nextKey)
      if (drop && drop.side !== 'inside') {
        const group = branches.get(dest)!
        const siblings: TreeKey[] = (folder ? group.folders : group.leaves).filter(k => k !== key)
        siblings.splice(siblings.indexOf(drop.target) + Number(drop.side === 'after'), 0, nextKey)
        const sorted = new Set(siblings)
        order = [...order.filter(k => !sorted.has(k)), ...siblings]
      }
      return { order, closed: prev.closed.map(translate).filter(p => !within(dest, p)) }
    })
    setCut(undefined)
    requestAnimationFrame(() => focusRow(nextKey))
    return true
  }
  function dropAt(key: TreeKey, drop: Drop) {
    const path = typeof key === 'string' ? joinPath(drop.parent, basename(key)) : drop.parent
    void relocate(key, path, drop)
  }
  const drag = useTreeDrag({ enabled: !!create && !busy, parent, allow: canDrop, expand: reveal, move: dropAt, importFiles })

  async function submit(value: string) {
    if (!prompt || !create || busy) return
    if (prompt.kind === 'book') {
      fileAt(value, false)
      reveal(value)
    } else if (prompt.key === null) {
      fileAt(value, true)
    } else {
      const key = prompt.key
      if (!exists(key)) { notify('项目已变动，请重新选择'); setPrompt(undefined); return }
      if (prompt.kind === 'rename' && typeof key === 'number') {
        if (!await change({ kind: 'rename', key, title: value })) return
      } else if (!await relocate(key, value)) return
    }
    setPrompt(undefined)
  }

  function menuFor(target: HTMLElement): MenuItem[] | undefined {
    if (!target.closest('.files-panel .rail-scroll,.index-row[data-note-id],.groups [data-book]') || target.closest('nav')) return
    const key = rowKey(target)
    if (key !== undefined && !exists(key)) return
    const items: MenuItem[] = []
    function add(label: string, icon: Glyph, run: MenuItem['run'], shortcut?: string, disabled = false, divider = false) {
      items.push({ label, icon, run, key: shortcut, disabled, divider })
    }
    const copy = async (text: string) => { await navigator.clipboard.writeText(text); notify('已复制') }
    const directory = typeof key === 'number' ? parent(key) : key || ''
    if (typeof key === 'number') {
      const note = byId.get(key)!
      add('打开笔记', 'page', () => open(key))
      if (create) add(note.pinned ? '取消收藏' : '收藏笔记', 'star', () => change({ kind: 'star', key }), undefined, busy)
      add('复制标题', 'copy', () => copy(note.title), 'Ctrl C')
      if (share) add(note.shared ? '管理分享' : '分享笔记', 'share', () => share(key), undefined, busy)
      if (!device) add(note.visibility === 'public' ? '复制笔记链接' : '复制自用链接', 'link', () => copy(`${location.origin}/notes/${key}`))
      if (create) add('另存私密副本', 'copy', () => duplicate(key), undefined, busy)
    } else {
      if (key) {
        add('打开笔记本', 'folder', () => go({ kind: 'volume', value: key }))
        add(closed.has(key) ? '展开笔记本' : '折叠笔记本', 'collapse', () => toggle(key))
        add('复制路径', 'copy', () => copy(key), 'Ctrl C')
      }
      if (create) {
        add(key ? '在此新建笔记' : '新建笔记', 'new', () => create(key || inbox), undefined, busy, !!key)
        add(key ? '新建子笔记本' : '新建笔记本', 'plus', () => showBook(key), undefined,
          busy || (!!key && key.split('/').length >= 5))
      }
    }
    if (create && key !== undefined && key !== inbox) {
      add('重命名', 'pen', () => showRename(key), 'F2', busy, true)
      add('移动到…', 'folder', () => showMove(key), undefined, busy)
      add('剪切', 'cut', () => { setCut(key); notify('请选择目标笔记本粘贴，Esc 取消') }, 'Ctrl X', busy)
    }
    if (create && cut !== undefined) {
      const dest: Drop = { parent: directory || (typeof cut === 'string' ? '' : inbox), target: directory, side: 'inside' }
      add('粘贴到此处', 'paste', () => dropAt(cut, dest), 'Ctrl V', busy || !canDrop(cut, dest))
      add('取消剪切', 'close', () => setCut(undefined), 'Esc')
    }
    if (key === undefined) {
      add(allClosed ? '展开全部笔记本' : '折叠全部笔记本', allClosed ? 'expandAll' : 'collapse', toggleAll, undefined, false, !!items.length)
      if (create && layout.order.length) add('恢复默认排序', 'undo', () => {
        recordLayout(() => setLayout(layout))
        setLayout(prev => ({ ...prev, order: [] }))
      })
      add('搜索笔记', 'find', search, 'Ctrl K')
    } else if (create && key !== inbox) {
      const branch = typeof key === 'string' ? branches.get(key) : undefined
      add(hidden.includes(key) ? '取消隐藏' : branch ? '隐藏笔记本' : '隐藏笔记', 'collapse', () => toggleHidden(key))
      add(branch ? '移除空笔记本' : '删除笔记', 'trash', () => remove(key), 'Del',
        busy || !!branch?.count || !!branch?.folders.length, true)
    }
    return items
  }

  useImperativeHandle(ref, () => ({ menuFor, moveDraft: path => setPrompt({ kind: 'move', key: null, initial: path }) }))

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.altKey || e.shiftKey) return
    const target = e.target as HTMLElement
    const key = rowKey(target)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      undoFile()
      return
    }
    if (key === undefined) return
    const mod = e.ctrlKey || e.metaKey
    const shortcut = mod ? 'Ctrl ' + e.key.toUpperCase() : e.key === 'Delete' ? 'Del' : e.key === 'Escape' ? 'Esc' : e.key
    const command = menuFor(target)?.find(item => item.key === shortcut)
    if (command) {
      e.preventDefault()
      if (!command.disabled && !e.repeat) void Promise.resolve(command.run()).catch(() => notify('无法写入剪贴板'))
      return
    }
    if (mod || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>(rowButtons)].filter(b => !b.closest('[inert]'))
    const pos = buttons.findIndex(b => rowKey(b) === key)
    if (e.key === 'ArrowLeft') {
      if (typeof key === 'string' && !closed.has(key)) toggle(key)
      else if (parent(key)) focusRow(parent(key))
    } else if (e.key === 'ArrowRight') {
      if (typeof key !== 'string') return
      if (closed.has(key)) toggle(key)
      else if (buttons[pos + 1] && parent(rowKey(buttons[pos + 1])!) === key) buttons[pos + 1].focus()
    } else {
      const index = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : pos + (e.key === 'ArrowUp' ? -1 : 1)
      buttons[index]?.focus()
    }
  }

  function more(name: string) {
    return <button className="tree-more" aria-label={`${name}的更多操作`} aria-haspopup="menu" title="更多操作 · Shift + F10">
      <Ink name="more" size={15} />
    </button>
  }
  function rows(parent: string): React.ReactNode {
    const { folders, leaves } = branches.get(parent)!
    return <>
      {folders.filter(path => showHidden || !hidden.includes(path)).map(path => {
        const name = basename(path)
        const folded = closed.has(path)
        const here = place?.kind === 'volume' && place.value === path
        return <div key={'folder:' + path} className="branch" data-hidden={hidden.includes(path) || undefined}>
          <div className={'branch-label' + (here ? ' here' : '')} data-book={path}
            data-cut={cut === path || undefined} {...drag.row(path)}>
            <button aria-label={(folded ? '展开' : '折叠') + name} aria-expanded={!folded} onClick={() => toggle(path)}>
              <Ink name="disclosure" size={12} />
            </button>
            <button className="branch-open" title={path} aria-current={here ? 'page' : undefined}
              onClick={() => go({ kind: 'volume', value: path })}>
              <Ink name={parent ? 'folder' : path === inbox ? 'import' : 'book'} size={16} />
              <span>{name}</span>
            </button>
            <small>{branches.get(path)!.count}</small>
            {create && <button className="under" title="在此新建笔记" aria-label={'在' + path + '中新建'} onClick={() => create(path)}>
              <Ink name="plus" size={15} />
            </button>}
            {more(path)}
          </div>
          <div className="fold-region" inert={folded} data-fold={folded}>
            <div className="leaves" role="group" aria-label={path}>{rows(path)}</div>
          </div>
        </div>
      })}
      {leaves.filter(id => showHidden || !hidden.includes(id)).map(id => {
        const note = byId.get(id)!
        const here = !place && id === current
        return <div className="note-row" key={id} data-hidden={hidden.includes(id) || undefined} data-note-id={id} data-cut={cut === id || undefined} {...drag.row(id)}>
          <button className={'leaf' + (here ? ' here' : '')} aria-current={here ? 'page' : undefined}
            title={note.title} aria-description={statusLabel(note)} onClick={() => open(id)}>
            <Ink name="md" size={15} />
            <span>{unsaved.has(id) && '*'}{note.title}</span>
            <NoteFlags note={note} />
          </button>
          {more(note.title)}
        </div>
      })}
    </>
  }
  const collapseLabel = (allClosed ? '展开' : '折叠') + '全部笔记本'
  const rootLabel = typeof drag.source === 'string' ? '移到顶层' : '移到收件箱'
  return <>
    <div className="file-tree" ref={root} {...drag.handlers}>
      <div className="tree-heading" data-drop={drag.rootDrop ? 'inside' : undefined}>
        {drag.source !== undefined ? rootLabel : '笔记本'}
        <div className="spacer" />
        {!place && active && <button className="mini" title="定位当前笔记" aria-label="定位当前笔记" onClick={locate}>
          <Ink name="focus" size={16} />
        </button>}
        <button className="mini" title={visibilityLabel} aria-label="显示隐藏项" aria-pressed={showHidden}
          onClick={() => setShowHidden(value => !value)}>
          <Ink name={showHidden ? 'eye' : 'eyeOff'} size={16}/>
        </button>
        <button className="mini" title={collapseLabel} aria-label={collapseLabel} onClick={toggleAll}>
          <Ink name={allClosed ? 'expandAll' : 'collapse'} size={16} />
        </button>
        {create && <button className="mini" title="新建笔记本" aria-label="新建笔记本" onClick={() => showBook()}>
          <Ink name="plus" />
        </button>}
      </div>
      <div className="volumes"  role="group" aria-label="文件树" onKeyDown={onKeyDown}>{rows('')}</div>
      <div className="tree-space" data-drop={drag.rootDrop ? 'inside' : undefined}>
        {drag.source !== undefined && <span>{rootLabel}</span>}
      </div>
    </div>
    {prompt && <TreeDialog {...{ prompt, paths, notes, max, busy }} close={() => setPrompt(undefined)} apply={submit} />}
  </>
}
