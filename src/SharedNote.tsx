import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, ApiError, dateLabel, type Note } from './data'
import { brand } from './config'
import { revealSection } from './details'
import { Ink } from './Ink'
import Markdown from './Markdown'
import './share.css'

type Document = Pick<Note, 'title' | 'body' | 'updatedAt'>

export default function SharedNote({ token, theme, toggleTheme }: {
  token: string; theme: string; toggleTheme: () => void
}) {
  const base = '/api/v1/shares/' + token
  const [note, setNote] = useState<Document>()
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const article = useRef<HTMLElement>(null)
  const [toc, setToc] = useState<{ id: string; label: string }[]>([])

  async function read(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    setError('')
    if (!/^[\w-]{32}$/.test(token)) return setError('分享链接无效')
    setBusy(true)
    try {
      const result = await api<Document>(base, event ? {
        method: 'POST', body: JSON.stringify({ password: new FormData(event.currentTarget).get('password') }),
      } : {})
      setNote(result)
      document.title = result.title + ' · ' + brand
    } catch (e) {
      const needsPassword = e instanceof ApiError && e.status === 401
      if (needsPassword) setLocked(true)
      if (!needsPassword || event) setError((e as Error).message)
    } finally { setBusy(false) }
  }

  useEffect(() => { void read() }, [token])
  useEffect(() => {
    if (!note || !article.current) return
    const headings = [...article.current.querySelectorAll<HTMLElement>('[id^="notes-heading-"]')]
    setToc(headings.map(h => ({ id: h.id, label: h.innerText })))
    const jump = () => {
      let hash = location.hash.slice(1)
      if (!hash) return
      try { hash = decodeURIComponent(hash) } catch { return }
      const anchor = document.getElementById(hash) || document.getElementById('notes-heading-' + hash)
      if (anchor && article.current?.contains(anchor)) revealSection(anchor)
    }
    jump()
    window.addEventListener('hashchange', jump)
    return () => window.removeEventListener('hashchange', jump)
  }, [note])

  return <main className="shared-page">
    <header>
      <a href="/"><img src="/brand-mark.svg" width="23" alt="" />{brand}</a>
      <span>只读分享</span>
      <button className="mini" onClick={toggleTheme} aria-label="切换明暗"><Ink name={theme === 'day' ? 'moon' : 'sun'} /></button>
    </header>
    {!note ? <section className="share-gate">
      {locked ? <form onSubmit={read}>
        <Ink name="lock" size={24} />
        <h1>这篇笔记需要密码</h1>
        <input type="password" name="password" autoFocus required maxLength={128}
          aria-label="分享密码" autoComplete="off" placeholder="输入分享密码" />
        <button className="primary" disabled={busy}>{busy ? '正在验证…' : '查看笔记'}</button>
      </form> : !error && <p>正在打开分享…</p>}
      {error && <p role="alert">{error}</p>}
    </section> : <article ref={article}>
      <div className="share-meta"><strong>{note.title}</strong><time>更新于 {dateLabel(note.updatedAt, true)}</time></div>
      {toc.length > 1 && <details className="share-toc">
        <summary>目录</summary>
        {toc.map(h => <a key={h.id} href={'#' + encodeURIComponent(h.id)}>{h.label}</a>)}
      </details>}
      <Markdown body={note.body || ''} shareBase={base} />
    </article>}
  </main>
}
