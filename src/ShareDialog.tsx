import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Note } from './data'
import { Ink } from './Ink'
import { ask } from './ConfirmDialog'
import { cloud } from './mode'
import { site } from './sync'
import './share.css'

type Share = { active: boolean; url?: string; passwordRequired?: boolean; expiresAt?: string }
export type ShareTarget = Pick<Note, 'id' | 'title' | 'visibility'>

export default function ShareDialog({ note, refresh, close }: {
  note: ShareTarget; refresh: () => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const link = useRef<HTMLInputElement>(null)
  const path = '/api/v1/admin/notes/' + note.id + '/share'
  const [share, setShare] = useState<Share>()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [days, setDays] = useState(7)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const url = share?.url ? new URL(new URL(share.url).pathname, cloud ? site : location.origin).href : ''

  useEffect(() => {
    dialog.current?.showModal()
    const controller = new AbortController()
    api<Share>(path, { signal: controller.signal })
      .then(setShare).catch(e => setError(e.message))
    return () => controller.abort()
  }, [path])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (share?.active && !await ask('重新生成分享链接？', '旧链接将立即失效，需把新链接发给读者。', '重新生成')) return
    setBusy(true)
    setError('')
    try {
      setShare(await api<Share>(path, { method: 'PUT', body: JSON.stringify({ days, password }) }))
      setPassword('')
      setEditing(false)
      setMessage('链接已生成')
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  async function revoke() {
    if (!await ask('停止分享？', '此链接及其图片访问权限将立即失效。', '停止分享')) return
    setBusy(true)
    try {
      await api(path, { method: 'DELETE' })
      setShare({ active: false })
      setPassword('')
      setError('')
      setMessage('已停止分享')
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setMessage('分享链接已复制')
    } catch {
      link.current?.select()
      setMessage('已选中链接，请手动复制')
    }
  }

  return (
    <dialog ref={dialog} className="dialog share-dialog" aria-labelledby="share-title"
      onCancel={e => { e.preventDefault(); if (!busy) close() }}>
      <header>
        <h2 id="share-title"><Ink name="share" /> 分享笔记</h2>
        <button className="mini" aria-label="关闭分享" disabled={busy} onClick={close}><Ink name="close" /></button>
      </header>
      <strong title={note.title}>{note.title}</strong>
      <p>读者可查看最后保存的正文和图片，后续保存会同步更新。{note.visibility === 'public'
        ? '当前笔记已公开，分享密码仅保护此链接。' : '笔记仍为私密，不会出现在公开列表。'}</p>
      {!share && !error && <p>正在读取分享设置…</p>}
      {share && (share.active && !editing ? <>
        <label>分享链接<input ref={link} value={url} readOnly onFocus={e => e.target.select()} /></label>
        <p>{share.passwordRequired ? '需要密码，请单独告知读者' : '知道链接即可查看'} · {share.expiresAt ?
          new Date(share.expiresAt).toLocaleString('zh-CN', { hour12: false }) + ' 到期' : '永久有效'}</p>
        <footer>
          <button className="revoke" disabled={busy} onClick={() => void revoke()}>停止分享</button>
          <button disabled={busy} onClick={() => { setEditing(true); setMessage('') }}>更改设置</button>
          <button className="primary" disabled={busy} onClick={() => void copy()}>复制链接</button>
        </footer>
      </> : <form onSubmit={save}>
        <label>访问密码
          <input type="password" autoComplete="new-password" value={password} maxLength={128} minLength={4}
            placeholder={share.active ? '输入新密码，留空取消密码' : '可选，至少 4 个字符'} onChange={e => setPassword(e.target.value)} />
        </label>
        <label>有效期
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            {[1, 7, 30, 0].map(n => <option key={n} value={n}>{n ? n + ' 天' : '永久有效'}</option>)}
          </select>
        </label>
        <footer>
          {share.active && <button type="button" disabled={busy} onClick={() => { setEditing(false); setPassword(''); setError('') }}>返回</button>}
          <button className="primary" disabled={busy}>{busy ? '正在生成…' : share.active ? '重新生成链接' : '生成分享链接'}</button>
        </footer>
      </form>)}
      {error ? <p role="alert">{error}</p> : message && <p role="status">{message}</p>}
    </dialog>
  )
}
