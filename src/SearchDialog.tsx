import { Loading } from './Loading'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Search } from './Ink'
import { NoteFlags, NoteIcon, statusLabel } from './NoteStatus'
import { dateLabel, useFetch, type Note } from './data'
import { navigate } from './router'

export default function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setActive(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    document.body.classList.add('no-scroll')
    return () => {
      window.clearTimeout(timer)
      document.body.classList.remove('no-scroll')
    }
  }, [open])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [query])

  const url = open ? '/api/v1/notes' + (debounced ? '?q=' + encodeURIComponent(debounced) : '') : null
  const { data, loading, error } = useFetch<{ notes: Note[]; total: number }>(url)
  const results = useMemo(() => (data?.notes ?? []).slice(0, 9), [data])

  useEffect(() => {
    setActive(0)
  }, [debounced, data])

  useEffect(() => {
    if (!open) return
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, onClose])

  if (!open) return null

  function choose(note: Note) {
    onClose()
    navigate(`/notes/${note.id}`)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(results.length - 1, index + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter' && results[active]) {
      event.preventDefault()
      choose(results[active])
    }
  }

  return (
    <div className="search-layer" role="presentation" onKeyDown={onKeyDown}>
      <button type="button" className="search-scrim" aria-label="关闭搜索" onClick={onClose} />
      <div className="search-panel" role="dialog" aria-modal="true" aria-label="搜索笔记">
        <div className="search-field">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索标题、标签与正文…"
            aria-label="搜索关键词"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="search-close" onClick={onClose}>
            ESC
          </button>
        </div>
        <div className="search-body">
          {loading && !data ? (
            <div className="search-hint"><Loading>正在搜索</Loading></div>
          ) : error ? (
            <div className="search-hint" role="alert">
              {error}
            </div>
          ) : results.length === 0 ? (
            <div className="search-empty">没有找到与「{debounced}」相关的笔记。</div>
          ) : (
            <>
              <div className="search-label">
                {debounced ? `找到 ${data?.total ?? results.length} 篇笔记` : '最近更新'}
              </div>
              <ul className="search-results" role="listbox" aria-label="搜索结果">
                {results.map((note, index) => (
                  <li key={note.id} role="option" aria-selected={index === active}>
                    <button
                      type="button"
                      className={'search-result' + (index === active ? ' is-active' : '')}
                      aria-description={statusLabel(note)}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(note)}
                    >
                      <span className="search-result-icon" aria-hidden="true">
                        <NoteIcon note={note} />
                      </span>
                      <span className="search-result-copy">
                        <strong>{note.title} <NoteFlags note={note} /></strong>
                        <small>{note.summary || '（暂无正文）'}</small>
                      </span>
                      <time dateTime={note.updatedAt}>{dateLabel(note.updatedAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="search-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>Enter</kbd> 打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>
  )
}
