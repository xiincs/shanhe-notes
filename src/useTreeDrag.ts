import { useEffect, useRef, useState, type DragEvent } from 'react'
import { inbox } from './Volumes'
import type { TreeKey } from './treeModel'

export type Drop = { target: TreeKey; parent: string; side: 'before' | 'after' | 'inside' }
const format = 'application/x-shanhe-tree'

export function rowKey(el: Element): TreeKey | undefined {
  const row = el.closest<HTMLElement>('[data-book],[data-note-id]')
  return row?.dataset.noteId ? Number(row.dataset.noteId) : row?.dataset.book
}
const external = (e: DragEvent) => e.dataTransfer.types.includes('Files')

export function useTreeDrag({ enabled, parent, allow, expand, move, importFiles }: {
  enabled: boolean
  parent: (key: TreeKey) => string
  allow: (key: TreeKey, drop: Drop) => boolean
  expand: (path: string) => void
  move: (key: TreeKey, drop: Drop) => void
  importFiles: (files: File[], path: string) => void
}) {
  const [source, setSource] = useState<TreeKey>()
  const [hover, setHover] = useState<Drop>()
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function leave() {
    clearTimeout(timer.current)
    setHover(undefined)
  }
  function end() {
    leave()
    setSource(undefined)
  }
  function destination(e: DragEvent, files: boolean): Drop | undefined {
    const el = e.target as HTMLElement
    const row = el.closest<HTMLElement>('[data-book],[data-note-id]')
    if (!row) {
      if (files || !el.closest('.tree-heading,.tree-space')) return
      const drop: Drop = { target: '', parent: typeof source === 'number' ? inbox : '', side: 'inside' }
      return source !== undefined && allow(source, drop) ? drop : undefined
    }
    const target = rowKey(row)!
    if (files) return { target, parent: typeof target === 'string' ? target : parent(target), side: 'inside' }
    if (source === undefined || target === source) return
    // Insertion lines only make sense between rows of the same kind.
    if (typeof source === typeof target) {
      const rect = row.getBoundingClientRect()
      const y = (e.clientY - rect.top) / rect.height
      if (typeof target === 'number' || y < 0.23 || y > 0.77) {
        const drop: Drop = { target, parent: parent(target), side: y < 0.5 ? 'before' : 'after' }
        return allow(source, drop) ? drop : undefined
      }
    }
    if (typeof target !== 'string') return
    const drop: Drop = { target, parent: target, side: 'inside' }
    return allow(source, drop) ? drop : undefined
  }
  function dragOver(e: DragEvent) {
    const files = external(e)
    if (!files && source === undefined) return
    const drop = enabled ? destination(e, files) : undefined
    if (!drop) {
      // Let the workspace handle files dropped outside a valid folder target.
      if (files) return
      e.preventDefault()
      e.stopPropagation()
      leave()
      e.dataTransfer.dropEffect = 'none'
      return
    }
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = files ? 'copy' : 'move'
    if (drop.target === hover?.target && drop.side === hover?.side) return
    clearTimeout(timer.current)
    setHover(drop)
    if (drop.side === 'inside' && typeof drop.target === 'string' && drop.target) {
      const path = drop.target
      timer.current = window.setTimeout(() => expand(path), 550)
    }
  }
  return {
    source,
    row: (key: TreeKey) => ({
      draggable: enabled && key !== inbox,
      'data-dragging': key === source || undefined,
      'data-drop': hover?.target === key ? hover.side : undefined,
    }),
    rootDrop: hover?.target === '',
    handlers: {
      onDragStart(e: DragEvent) {
        const key = rowKey(e.target as Element)
        if (!enabled || key === undefined || key === inbox) {
          e.preventDefault()
          return
        }
        setSource(key)
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData(format, String(key))
      },
      onDragOver: dragOver,
      onDragLeave(e: DragEvent) {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) leave()
      },
      onDragEnd: end,
      onDrop(e: DragEvent) {
        const files = external(e)
        if (!files && source === undefined) return
        const drop = enabled ? destination(e, files) : undefined
        if (!drop && files) return
        e.preventDefault()
        e.stopPropagation()
        end()
        if (!drop) return
        if (files) importFiles(Array.from(e.dataTransfer.files), drop.parent)
        else if (source !== undefined) move(source, drop)
      },
    },
  }
}
