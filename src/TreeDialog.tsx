import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ink } from './Ink'
import { parentOf, validPath, within } from './Volumes'
import { basename, joinPath, moveError, type TreeKey } from './treeModel'
import type { Note } from './data'

export type TreePrompt =
  | { kind: 'book'; initial: string }
  | { kind: 'rename'; key: TreeKey; initial: string }
  | { kind: 'move'; key: TreeKey | null; initial: string }

export default function TreeDialog({ prompt, paths, notes, max, busy, close, apply }: {
  prompt: TreePrompt
  paths: string[]
  notes: Note[]
  max: number
  busy: boolean
  close: () => void
  apply: (value: string) => void
}) {
  const [value, setValue] = useState(prompt.initial)
  const input = useRef<HTMLInputElement>(null)
  const { kind } = prompt
  const key = prompt.kind === 'book' ? null : prompt.key
  const folder = typeof key === 'string'
  const rename = kind === 'rename'
  const action = kind === 'book' ? '创建' : rename ? '重命名' : '移动'
  const title = kind === 'book' ? '新建笔记本' : action + (folder ? '笔记本' : '笔记')
  const name = value.trim()
  const topLevel = kind === 'move' && folder && !name
  const path = validPath(name, max)
  const result = rename ? (folder ? joinPath(parentOf(key), name) : name)
    : kind === 'move' && folder ? joinPath(path, basename(key)) : path
  const unchanged = kind !== 'book' && name === prompt.initial
  let error = ''
  if (name && !unchanged) {
    if (rename && !folder) {
      if (Array.from(name).length > 120 || /\p{Cc}/u.test(name)) error = '标题最多 120 字，不能包含控制字符'
      else if (notes.some(n => n.id !== key && n.title.trim().toLowerCase() === name.toLowerCase()))
        error = '已有同名笔记，请更换标题'
    } else if (rename && name.includes('/')) error = '名称不能含 /，更改层级请使用「移动到」'
    else if (!path) error = `路径无效，最多 5 层、共 ${max} 字`
    else if (kind === 'book' && paths.includes(path)) error = '此笔记本已存在'
  }
  if (!error && !unchanged && folder && (name || topLevel)) error = moveError(key, result, paths, max)
  const disabled = busy || unchanged || !!error || (!name && !topLevel)
  const destinations = folder ? ['', ...paths.filter(p => !within(p, key))] : paths

  useEffect(() => {
    const field = input.current!
    field.focus()
    if (kind !== 'book') field.select()
    else field.setSelectionRange(field.value.length, field.value.length)
  }, [kind])

  return createPortal(<>
    <button className="curtain tree-curtain" aria-label="关闭浮层" tabIndex={-1} onClick={close} />
    <form className="dialog tree-dialog" role="dialog" aria-label={title} aria-modal="true"
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        } else if (e.key === 'Tab') {
          const controls = e.currentTarget.querySelectorAll<HTMLElement>('input,button:enabled')
          const last = controls[controls.length - 1]
          if (e.shiftKey && e.target === controls[0]) { e.preventDefault(); last.focus() }
          else if (!e.shiftKey && e.target === last) { e.preventDefault(); controls[0].focus() }
        }
      }}
      onSubmit={e => { e.preventDefault(); if (!disabled) apply(result) }}>
      <h2>{title}</h2>
      <input ref={input} aria-label={rename ? (folder ? '笔记本名称' : '笔记标题') : '笔记本路径'}
        autoComplete="off" spellCheck={false} placeholder={folder && !rename ? '顶层' : '高等数学 / 微积分'}
        value={value} onChange={e => setValue(e.target.value)} aria-invalid={!!error} />
      {error ? <p role="alert">{error}</p> : <p>{rename && !folder
        ? '其他笔记中指向原名的双链不会自动改名。'
        : folder ? `目标：${result || key}，包含所有子笔记本和笔记。`
          : '用 / 建立子层级。公开笔记的路径对访客可见。'}</p>}
      {!rename && <div className="destinations">
        {destinations.map(p => (
          <button type="button" key={p} aria-current={p === name}
            onClick={() => { setValue(p + (kind === 'book' ? '/' : '')); input.current?.focus() }}>
            <Ink name={p ? 'folder' : 'library'} size={15} />{p || '顶层'}
          </button>
        ))}
      </div>}
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button className="primary" disabled={disabled}>{action}</button>
      </footer>
    </form>
  </>, document.body)
}
