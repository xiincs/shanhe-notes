import { useState } from 'react'
import type { Note } from './data'
import { Ink } from './Ink'
import { volume } from './Volumes'

function escapeLabel(s: string) {
  return s.replace(/[\\[\]]/g, (char) => '\\' + char)
}

export default function LinkPicker({
  notes,
  initial,
  wiki,
  apply,
  close,
}: {
  notes: Note[]
  initial: string
  wiki: boolean
  apply: (text: string) => void
  close: () => void
}) {
  const [internal, setInternal] = useState(wiki)
  const [label, setLabel] = useState(initial)
  const [address, setAddress] = useState('')
  const [term, setTerm] = useState('')
  const [selected, setSelected] = useState(0)
  const [error, setError] = useState('')
  const matches = notes.filter((n) =>
    (n.title + ' ' + volume(n)).toLowerCase().includes(term.trim().toLowerCase()),
  )
  function insertNote(n: Note) {
    const alias = label.trim()
    if (/[|\]\n]/.test(alias) || /[|\[\]\n]/.test(n.title)) {
      apply('[' + escapeLabel(alias || n.title) + '](/notes/' + n.id + ')')
      return
    }
    apply('[[' + n.title + (alias && alias !== n.title ? '|' + alias : '') + ']]')
  }
  return (
    <form
      role="dialog"
      aria-label="插入链接"
      className="dialog link-picker"
      onSubmit={(event) => {
        event.preventDefault()
        if (internal) {
          if (matches[selected]) insertNote(matches[selected])
          return
        }
        try {
          const raw = address.trim()
          const url = new URL(/^([a-z]+:)/i.test(raw) ? raw : 'https://' + raw)
          if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) throw new Error()
          apply(
            '[' +
              escapeLabel(label.trim() || url.hostname || raw) +
              '](' +
              url.href.replaceAll('(', '%28').replaceAll(')', '%29') +
              ')',
          )
        } catch {
          setError('请填写有效的网址或邮箱链接')
        }
      }}
    >
      <div className="picker-tabs">
        <button type="button" aria-pressed={internal} onClick={() => setInternal(true)}>
          <Ink name="page" size={15} />
          笔记
        </button>
        <button type="button" aria-pressed={!internal} onClick={() => setInternal(false)}>
          <Ink name="link" size={15} />
          网页
        </button>
      </div>
      <input
        value={label}
        placeholder="显示文字（选填）"
        aria-label="显示文字"
        onChange={(e) => setLabel(e.target.value)}
      />
      {internal ? (
        <>
          <input
            key="notes"
            autoFocus
            value={term}
            aria-label="查找笔记"
            placeholder="按标题或笔记本查找"
            onChange={(e) => {
              setSelected(0)
              setTerm(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
              e.preventDefault()
              const next = Math.max(0, Math.min(matches.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)))
              setSelected(next)
              e.currentTarget.form
                ?.querySelectorAll('.destinations button')
                [next]?.scrollIntoView({ block: 'nearest' })
            }}
          />
          <div className="destinations">
            {matches.map((n, i) => (
              <button type="button" key={n.id} aria-current={selected === i} onClick={() => insertNote(n)}>
                <Ink name="md" size={16} />
                <span>
                  {n.title}
                  <small>{volume(n)}</small>
                </span>
              </button>
            ))}
            {!matches.length && <p>没有找到相关笔记</p>}
          </div>
        </>
      ) : (
        <>
          <input
            key="url"
            autoFocus
            required
            aria-label="链接地址"
            placeholder="https://"
            value={address}
            onChange={(e) => {
              setError('')
              setAddress(e.target.value)
            }}
          />
          {error && <p role="alert">{error}</p>}
        </>
      )}
      <footer>
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={internal && !matches.length}>
          插入链接
        </button>
      </footer>
    </form>
  )
}
