import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Ink } from './Ink'

type Choice = 'cancel' | 'discard' | 'confirm'
let pending = false

type DialogOptions = {
  title: string
  message: ReactNode
  action: string
  discard?: string
  danger?: boolean
}

function ConfirmDialog({ title, message, action, discard, danger, finish }: DialogOptions & {
  finish: (choice: Choice) => void
}) {
  const noteAction = !!discard || danger
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
    if (danger) dialog.current?.querySelector<HTMLButtonElement>('.cancel')?.focus()
  }, [danger])

  return (
    <dialog ref={dialog} className={noteAction ? 'dialog confirmation note-dialog' : 'dialog confirmation'} aria-labelledby="confirm-title"
      aria-describedby="confirm-message" onCancel={event => {
        event.preventDefault()
        finish('cancel')
      }} onClick={event => {
        if (event.target === event.currentTarget) finish('cancel')
      }}>
      <section>
        <header className="confirmation-head">
          {!noteAction && <Ink name="alert" size={17} />}
          <h2 id="confirm-title">{title}</h2>
        </header>
        <p id="confirm-message">{message}</p>
        <footer>
          {noteAction && <button className={danger ? 'primary destructive' : 'primary'} autoFocus={!danger}
            onClick={() => finish('confirm')}>{action}</button>}
          {discard && <button onClick={() => finish('discard')}>{discard}</button>}
          <button className="cancel" autoFocus={!discard} onClick={() => finish('cancel')}>取消</button>
          {!noteAction && <button className="primary" onClick={() => finish('confirm')}>{action}</button>}
        </footer>
      </section>
    </dialog>
  )
}

function choose(options: DialogOptions): Promise<Choice> {
  if (pending) return Promise.resolve('cancel')
  pending = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return new Promise(resolve => {
    function finish(choice: Choice) {
      host.querySelector('dialog')?.close()
      root.unmount()
      host.remove()
      pending = false
      resolve(choice)
    }
    root.render(<ConfirmDialog {...options} finish={finish} />)
  })
}

export async function ask(title: string, message: ReactNode, action: string) {
  return (await choose({ title, message, action })) === 'confirm'
}

export async function askDelete(name: string, dirty: boolean) {
  return (await choose({
    title: '删除笔记',
    message: <>确定要删除《{name || '未命名笔记'}》吗？<br />副本保存在本机回收站，恢复后将生成新的私密笔记。{dirty && '未保存的修改也会丢失。'}</>,
    action: '删除',
    danger: true,
  })) === 'confirm'
}

export async function askPurge(name: string) {
  return (await choose({
    title: '永久删除笔记',
    message: <>确定要永久删除《{name || '未命名笔记'}》的本机副本吗？<br />删除后无法从回收站恢复。</>,
    action: '永久删除',
    danger: true,
  })) === 'confirm'
}

export function askUnsaved(count = 1) {
  return choose({
    title: '保存',
    message: count > 1 ? <>是否保存全部 {count} 个文档的修改？<br />放弃将丢失所有未保存的修改。</> : <>是否保存对此文档所做的修改？<br />如果不保存，本次修改将丢失。</>,
    action: '保存',
    discard: '放弃修改',
  })
}
