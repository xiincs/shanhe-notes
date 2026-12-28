import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Ink } from './Ink'
import GithubSlugger from 'github-slugger'
import type { LinkRef } from './data'

export function headings(body: string) {
  const slugger = new GithubSlugger()
  let fence = ''
  const lines = body.split('\n')
  const items: { line: number; depth: number; label: string; slug: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const code = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (code) {
      if (!fence) fence = code[1]
      else if (code[1].startsWith(fence)) fence = ''
      continue
    }
    if (fence || !line) continue
    const atx = line.match(/^ {0,3}(#{1,6})\s+(.+)/)
    const alt = !atx && line.trim() && lines[i + 1]?.match(/^ {0,3}(=+|-+)\s*$/)
    if (!atx && !alt) continue
    const depth = atx ? atx[1].length : alt && alt[1][0] === '=' ? 1 : 2
    const label = (atx ? atx[2] : line)
      .replace(/\s+#+\s*$/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]/g, '')
      .trim()
    items.push({ line: i + 1, depth, label, slug: slugger.slug(label) })
  }
  return items
}

export function useDocumentStats(body: string, generation: number) {
  const key = body.length > 12000 ? generation : -1
  const [snapshot, setSnapshot] = useState({ body, key })
  const delay = key !== -1 && snapshot.key === key
  useEffect(() => {
    if (!delay) {
      if (snapshot.key !== key) setSnapshot({ body, key })
      return
    }
    if (snapshot.body === body) return
    const timer = setTimeout(() => setSnapshot({ body, key }), 150)
    return () => clearTimeout(timer)
  }, [body, key, delay])
  const text = delay ? snapshot.body : body
  const previous = useRef<ReturnType<typeof headings>>([])
  return useMemo(() => {
    const next = headings(text)
    const old = previous.current
    if (next.length !== old.length || next.some((h, i) =>
      h.line !== old[i].line || h.depth !== old[i].depth || h.label !== old[i].label)) previous.current = next
    return { outline: previous.current, chars: text.replace(/\s/g, '').length }
  }, [text])
}

function Outline({
  title,
  items,
  active,
  backlinks,
  open,
  jump,
  top,
}: {
  title: string
  items: ReturnType<typeof headings>
  active: number
  backlinks: LinkRef[]
  open: (id: number) => void
  jump: (line: number, i: number) => void
  top: () => void
}) {
  const [closed, setClosed] = useState<Set<number>>(new Set())
  const root = useRef<HTMLDivElement>(null)
  const depth = Math.min(2, ...items.map((i) => i.depth))
  const current = active
  useEffect(() => {
    const current = root.current?.querySelector('.reading')
    if (current && root.current) {
      const box = current.getBoundingClientRect(),
        list = root.current.getBoundingClientRect()
      if (box.top < list.top || box.bottom > list.bottom) current.scrollIntoView({ block: 'nearest' })
    }
  }, [active])
  // Consume each heading once, retaining child groups while they collapse.
  let index = 0
  function renderBranch(parentDepth: number): ReactNode[] {
    const rows: ReactNode[] = []
    while (index < items.length && items[index].depth > parentDepth) {
      const i = index++
      const h = items[i]
      const nest = items[index]?.depth > h.depth
      const folded = closed.has(h.line)
      const children = nest ? renderBranch(h.depth) : null
      const selected = current === i || (folded && current > i && current < index)
      rows.push(
        <div key={h.line}>
          <div
            className={'outline-row' + (selected ? ' reading' : '')}
            style={{ paddingLeft: Math.max(0, h.depth - depth) * 14 }}
          >
            {nest ? (
              <button
                className="disclosure"
                aria-label={(folded ? '展开' : '折叠') + h.label}
                aria-expanded={!folded}
                onClick={() =>
                  setClosed((prev) => {
                    const next = new Set(prev)
                    if (folded) next.delete(h.line)
                    else next.add(h.line)
                    return next
                  })
                }
              >
                <Ink name="disclosure" size={12} />
              </button>
            ) : (
              <span />
            )}
            <button
              className="outline-jump"
              aria-current={selected ? 'location' : undefined}
              onClick={() => jump(h.line, i)}
              title={h.label}
            >
              {h.label}
            </button>
          </div>
          {nest && (
            <div className="fold-region" inert={folded} data-fold={folded}>
              <div className="outline-children">{children}</div>
            </div>
          )}
        </div>,
      )
    }
    return rows
  }

  return (
    <div className="outline-scroll rail-scroll" ref={root}>
      <div className="outline-lines">
        <button className="outline-root" onClick={top} title="返回文首">
          {title || '未命名笔记'}
        </button>
        {renderBranch(0)}
        {!items.length && <p className="quiet">用 # 和空格创建标题，章节会出现在这里。</p>}
      </div>
      {!!backlinks.length && (
        <div className="backlinks">
          <h2>反向链接 · {backlinks.length}</h2>
          {backlinks.map((n) => (
            <button key={n.id} onClick={() => open(n.id)}>
              <Ink name="link" size={14} />
              {n.title}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default memo(Outline)
