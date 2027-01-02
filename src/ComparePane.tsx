import { useEffect, useState, useRef, type ReactNode } from 'react'
import { localFiles, storageKey } from './mode'
import { api, useFetch, type Note } from './data'
import { labels, volume } from './Volumes'
import { notePayload } from './treeModel'

export function ComparePane({paneId, reorder, notes, active, editable, notebooks, close, reload, render, add}: {
  paneId: number
  reorder: (from: number) => void
  notes: Note[]
  active?: number
  editable: boolean
  notebooks?: boolean
  close: () => void
  reload: () => void
  render: (body: string) => ReactNode
  add: () => void
}) {
  const choices = notes.filter(n => n.id !== active)
  const [id, select] = useState<number | undefined>(() => choices[(paneId - 1) % Math.max(1, choices.length)]?.id)
  const source = useFetch<Note>(id ? '/api/v1/notes/' + id + (localFiles ? '?peer=1' : '?raw=1') : null)
  const [entry, edit] = useState<Note>()
  const [saving, lock] = useState(false)
  const [error, report] = useState('')
  const pane = useRef<HTMLElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (entry) editor.current?.focus()
  }, [entry?.id])
  useEffect(() => {
    if (!entry) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [!!entry])
  useEffect(() => {
    if (!entry) return
    try { sessionStorage.setItem(storageKey('compare:' + entry.id), JSON.stringify(entry)) }
    catch { report('浏览器无法暂存，请及时保存') }
  }, [entry])
  function clear() {
    try { if (entry) sessionStorage.removeItem(storageKey('compare:' + entry.id)) } catch {}
    edit(undefined)
  }
  function begin(note: Note) {
    let stored: string | null = null
    try { stored = sessionStorage.getItem(storageKey('compare:' + note.id)) } catch {}
    if (stored && confirm('恢复此栏上次未保存的修改？')) {
      try {
        const cached: Note = JSON.parse(stored)
        if (cached.id === note.id && typeof cached.body === 'string') return edit(cached)
      } catch {}
    }
    edit(note)
  }
  function discard() {
    return !entry || confirm('放弃这一栏的修改？')
  }
  async function save() {
    if (!entry || saving || active === entry.id) return
    report('')
    lock(true)
    try {
      const payload = notePayload(
        { ...entry, tags: labels(entry.tags), body: entry.body ?? '' },
        volume(entry), notebooks,
      )
      const saved = await api<Note>('/api/v1/admin/notes/' + entry.id, {
        method: 'PUT',
        headers: { 'If-Match': JSON.stringify(entry.updatedAt) },
        body: JSON.stringify(payload),
      })
      source.setData({ ...entry, ...saved, body: entry.body })
      clear()
      reload()
    } catch (e) { report(e instanceof Error ? e.message : '保存失败') }
    finally { lock(false) }
  }
  return <aside className="reference" ref={pane}>
    <div className="pane-grip" title="拖动调整栏宽" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId) || !pane.current) return
        const width = pane.current.getBoundingClientRect().right - e.clientX
        pane.current.style.flex = '0 0 ' + Math.max(220,Math.min(innerWidth * .7,width)) + 'px'
      }}/>
    <header onDragOver={e => {
      if (e.dataTransfer.types.includes('application/x-notes-pane')) e.preventDefault()
    }} onDrop={e => {
      const from = e.dataTransfer.getData('application/x-notes-pane')
      if (!from) return
      e.preventDefault()
      reorder(Number(from))
    }}>
      <button draggable title="拖动交换栏位" onDragStart={e => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-notes-pane',String(paneId))
      }}>⠿</button>
      <select aria-label="选择对照笔记" disabled={saving} value={id ?? ''} onChange={e => {
        if (!discard()) return
        select(Number(e.target.value) || undefined)
        clear()
        report('')
      }}>
        <option value="">选择笔记</option>
        {notes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
      </select>
      {entry ? <>
        <button disabled={saving || active === id} onClick={save}>保存</button>
        <button disabled={saving} onClick={() => discard() && clear()}>取消</button>
      </> : editable && id && active !== id && source.data?.id === id &&
        <button onClick={() => source.data && begin(source.data)}>编辑</button>}
      <button title="增加一栏" onClick={add}>＋</button>
      <button aria-label="关闭对照" title="关闭此栏" disabled={saving} onClick={() => discard() && (clear(), close())}>×</button>
    </header>
    {error && <span role="alert">{error}</span>}
    {entry ? <textarea ref={editor} aria-label="编辑对照笔记" disabled={saving} value={entry.body ?? ''}
      onChange={e => edit({...entry,body:e.target.value})}/> :
      <div className="reference-scroll">{source.error || (source.data?.id === id && id && render(source.data?.body ?? ''))}</div>}
  </aside>
}
