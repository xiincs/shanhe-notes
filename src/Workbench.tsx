import { useEffect, useRef, useState, type Dispatch, type Ref, type SetStateAction } from 'react'
import { api, safeAvatar, type Note, type Profile } from './data'
import { storageKey } from './mode'
import { Ink } from './Ink'
import { inbox, volume, labels, type VolumeProps } from './Volumes'
import { notePayload } from './treeModel'
import { isImage } from './image'
import { storeImage } from './transfer'
import { TaskCalendar } from './TaskCalendar'
import './workbench.css'

function DocumentIcon() {
  return <svg width="19" height="22" viewBox="0 0 19 22" aria-hidden="true">
    <path fill="#4984f6" d="M3 1h8l6.5 6.4V19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2"/>
    <path fill="#a4c7ff" d="M11 1v4.6a1.8 1.8 0 0 0 1.8 1.8h4.7Z"/>
    <path stroke="white" strokeWidth="1.25" strokeLinecap="round" d="M5.3 11h7.9m-7.9 3.5h5.5"/>
  </svg>
}

const homeKey = storageKey('home')
export function startsOnWorkbench() {
  try { return localStorage.getItem(homeKey) === 'workbench' } catch { return false }
}

function age(value: string, now: Date) {
  const date = new Date(value)
  const minutes = Math.floor((+now - +date) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  if (minutes < 10080) return Math.floor(minutes / 1440) + ' 天前'
  return date.toLocaleDateString('zh-CN')
}

type Capture = { text: string; files: File[]; drafts: Map<string, string> }

type Props = Pick<VolumeProps, 'notes' | 'go' | 'open' | 'create'> & {
  profile?: Profile
  saveButton: Ref<HTMLButtonElement>
  capture: Capture
  setCapture: Dispatch<SetStateAction<Capture>>
  search: () => void
  reload: () => void
  notebooks?: boolean
  busy: boolean
  pending: Set<number>
  notify: (message: string) => void
}

export default function Workbench({ profile, saveButton, capture, setCapture, notes, open, go, create, search, busy, pending, notebooks, reload, notify }: Props) {
  const [agenda, setAgenda] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const books = new Map<string, number>()
  for (const note of notes) {
    const path = volume(note).split('/')[0]
    books.set(path, (books.get(path) ?? 0) + 1)
  }
  useEffect(() => {
    const observer = new ResizeObserver(([box]) => {
      if (box.contentRect.width > 740) setAgenda(false)
    })
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  const name = profile?.displayName?.trim()
  const personal = name && !['本机笔记库', '站长笔记库', '在线笔记库'].includes(name)
  const [home, setHome] = useState(startsOnWorkbench)
  const [ascending, setAscending] = useState(false)
  const [compact, setCompact] = useState(() => {
    try { return localStorage.getItem(storageKey('wb-density')) === 'compact' } catch { return false }
  })
  const [menu, setMenu] = useState(false)
  const options = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    function outside(e: Event) {
      if (!options.current?.contains(e.target as Node)) setMenu(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      setMenu(false)
      options.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])
  const [now, setNow] = useState(() => new Date())
  const [filter, setFilter] = useState('最近编辑')
  const [selected, setSelected] = useState<string>()
  const { text, files } = capture
  const setFiles = (files: File[]) => setCapture(prev => ({ ...prev, files }))
  const setText = (text: string) => setCapture(prev => ({ ...prev, text }))
  const [saving, setSaving] = useState(false)
  const [retry, setRetry] = useState(0)
  const [daily, setDaily] = useState<Note>()
  const [failure, setFailure] = useState('')
  const [offset, setOffset] = useState(0)
  const [fading, setFading] = useState(false)
  useEffect(() => {
    if (!fading) return
    const timer = window.setTimeout(() => {
      setOffset(current => current + 1)
      setFading(false)
    }, 160)
    return () => window.clearTimeout(timer)
  }, [fading])
  function rotateReview() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOffset(current => current + 1)
    } else {
      setFading(true)
    }
  }
  const picker = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLElement>(null)
  const [holding, setHolding] = useState(false)
  useEffect(() => {
    // A blur on pointerdown must not slide the intended click target out from under the pointer.
    function press(e: PointerEvent) {
      const el = composer.current
      if (el?.contains(document.activeElement) && !el.contains(e.target as Node)) setHolding(true)
    }
    const release = () => setHolding(false)
    document.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('blur', release)
    return () => {
      document.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('blur', release)
    }
  }, [])
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000)
    return () => clearInterval(timer)
  }, [])
  const today = now.toLocaleDateString('sv-SE')
  const day = selected ?? today
  const task = capture.drafts.get(day) ?? ''
  function setTask(value: string) {
    setCapture(prev => {
      const drafts = new Map(prev.drafts)
      if (value) drafts.set(day, value)
      else drafts.delete(day)
      return { ...prev, drafts }
    })
  }
  function selectDay(key: string) {
    setSelected(key === today ? undefined : key)
  }
  const date = new Date(day + 'T12:00:00')
  const week = Array.from('一二三四五六日', (label, i) => {
    const d = new Date(date)
    d.setDate(date.getDate() - (date.getDay() + 6) % 7 + i)
    return { label, key: d.toLocaleDateString('sv-SE'), number: d.getDate() }
  })
  const title = '今天待办 · ' + day
  const entry = notes.find(n => n.title === title && labels(n.tags).includes('每日待办'))
  const locked = entry && (entry.visibility !== 'private' || entry.shared || pending.has(entry.id))
  useEffect(() => {
    setFailure('')
    if (!entry || locked) {
      setDaily(undefined)
      return
    }
    let active = true
    api<Note>('/api/v1/notes/' + entry.id + '?raw=1').then(n => {
      if (!active) return
      if (n.updatedAt !== entry.updatedAt) reload()
      else setDaily(n)
    }).catch(() => { if (active) setFailure('清单读取失败，请重试') })
    return () => { active = false }
  }, [entry?.id, entry?.updatedAt, locked, retry, reload])
  const current = entry && entry.id === daily?.id && daily.updatedAt === entry.updatedAt ? daily : undefined
  // Retain the visible checklist while a newer revision loads. Only current is writable.
  const lines = (entry && !locked && entry.id === daily?.id ? daily.body ?? '' : '').split('\n')
  const tasks = lines.flatMap((line, i) => {
    const match = line.match(/^- \[([ xX])\] (.+)/)
    return match ? [{ i, done: match[1] !== ' ', text: match[2] }] : []
  })
  const done = tasks.filter(t => t.done).length
  const recent = notes.filter(n => !n.title.startsWith('今天待办 · ') || !labels(n.tags).includes('每日待办')).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))
  const visible = recent.filter(n => filter === '收藏' ? n.pinned : filter === '收件箱' ? volume(n) === inbox : true)
  if (ascending) visible.reverse()
  const checklistDays = new Set(notes.filter(n => n.title.startsWith('今天待办 · ') && labels(n.tags).includes('每日待办')).map(n => n.title.slice(-10)))
  const [seed] = useState(() => Math.random().toString(36))
  const order = (id: number) => {
    let hash = 2166136261
    for (const char of seed + id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
    return hash >>> 0
  }
  const pool = recent.map(note => ({ note, rank: order(note.id) }))
    .sort((a, b) => a.rank - b.rank).map(entry => entry.note)
  const pageSize = Math.min(2, pool.length)
  const first = (offset * pageSize) % Math.max(1, pool.length)
  const slides = Array.from({ length: pageSize }, (_, index) => pool[(first + index) % pool.length])


  const disabled = busy || saving
  function toggleHome() {
    try {
      if (home) localStorage.removeItem(homeKey)
      else localStorage.setItem(homeKey, 'workbench')
      setHome(!home)
    } catch { notify('无法保存首页偏好') }
  }
  async function write(name: string, body: string, tags: string[], original?: Note) {
    const payload = notePayload({ title: name, body, tags, visibility: 'private', pinned: original?.pinned ?? false },
      original ? volume(original) : inbox, notebooks)
    const saved = await api<Note>('/api/v1/admin/notes' + (original ? '/' + original.id : ''), {
      method: original ? 'PUT' : 'POST',
      headers: original ? { 'If-Match': JSON.stringify(original.updatedAt) } : {},
      body: JSON.stringify(payload),
    })
    reload()
    return saved
  }
  async function commit(todo?: number | 'add') {
    if (disabled) return
    setSaving(true)
    try {
      if (todo !== undefined) {
        if (entry && (!current || locked || current.shared || current.visibility !== 'private')) return
        if (todo === 'add') {
          if (!task.trim()) return
          if (!current?.body) lines.length = 0
          lines.push('- [ ] ' + task.trim())
        } else lines[todo] = lines[todo].replace(/^(- \[)([ xX])/, (_, prefix, x) => prefix + (x === ' ' ? 'x' : ' '))
        await write(title, lines.join('\n'), current ? labels(current.tags) : ['每日待办'], current)
        if (todo === 'add') setTask('')
      } else {
        if (!text.trim() && !files.length) return
        const blocks = [text.trim()]
        for (const file of files) blocks.push('![](' + await storeImage(file) + ')')
        const base = Array.from(text.trim().split('\n')[0] || '图片速记').slice(0, 40).join('')
        let name = base
        for (let i = 2; notes.some(n => n.title.toLowerCase() === name.toLowerCase()); i++) name = base + ' ' + i
        await write(name, blocks.filter(Boolean).join('\n\n'), [])
        setCapture(prev => prev.text === text && prev.files === files ? { ...prev, text: '', files: [] } : prev)
        notify('已保存到收件箱')
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '保存失败，请重试')
      reload()
    } finally { setSaving(false) }
  }
  const hour = now.getHours()
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  return <div ref={frame} className="wb-scroll">
    <div className="wb" data-compact={compact || undefined}>
      <div className="wb-hero">
        <header>
          <div className="wb-user">
            {profile?.avatar && <img alt="" width="46" height="46" src={safeAvatar(profile.avatar)}/>}
            <div>
              <h1 title={personal ? name : undefined}>{greeting}{personal && '，' + name}</h1>
              <small>{now.getMonth()+1}月{now.getDate()}日 · 星期{'日一二三四五六'[now.getDay()]}</small>
            </div>
          </div>
          <div className="wb-tools">
            <button className="wb-search" onClick={search} aria-label="搜索"><Ink name="find" size={16}/><span>搜索</span><kbd>Ctrl K</kbd></button>
            <button className="wb-blue" onClick={() => create?.(inbox)}><Ink name="plus" size={16}/>新建</button>
            <div className="wb-options" ref={options}>
              <button aria-label="工作台选项" title="工作台选项" aria-expanded={menu} onClick={() => setMenu(!menu)}><Ink name="more" size={19}/></button>
              <div className="wb-menu" inert={!menu}>
                <button role="switch" aria-checked={home} onClick={toggleHome}>设为首页<i/></button>
                <button role="switch" aria-checked={compact} onClick={() => {
                  try {
                    localStorage.setItem(storageKey('wb-density'), compact ? 'normal' : 'compact')
                    setCompact(!compact)
                  } catch { notify('无法保存列表偏好') }
                }}>紧凑列表<i/></button>
              </div>
            </div>
          </div>
        </header>
        <section onPointerMove={e => {
          const box = e.currentTarget.getBoundingClientRect()
          e.currentTarget.style.setProperty('--glow', (e.clientX - box.left) + 'px ' + (e.clientY - box.top) + 'px')
        }} ref={composer} className="wb-quick" onClick={e => {
          if (e.target === e.currentTarget) e.currentTarget.querySelector('textarea')?.focus()
        }} data-expanded={holding || !!text || !!files.length || undefined} onDrop={e => {
          const images = Array.from(e.dataTransfer.files).filter(isImage)
          if (!images.length || saving) return
          e.preventDefault()
          e.stopPropagation()
          setFiles([...files, ...images])
        }}>
          <Ink name="pen" size={17}/><textarea rows={1} aria-label="快速记录" placeholder="随手记…" value={text} disabled={saving}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') e.currentTarget.blur()
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void commit()
              }
            }}
            onPaste={e => {
              const images = Array.from(e.clipboardData.files).filter(isImage)
              if (images.length) { e.preventDefault(); setFiles([...files, ...images]) }
            }}/>
          <input type="file" hidden multiple accept="image/*" ref={picker} onChange={e => {
            setFiles([...files, ...Array.from(e.target.files ?? []).filter(isImage)])
            e.target.value = ''
          }}/>
          <button className="wb-attach" aria-label="添加图片" title="添加图片" disabled={saving} onClick={() => picker.current?.click()}><Ink name="image"/></button>
          <div className="wb-files">{files.map((f,i) => <button className="wb-file" key={i} disabled={saving} onClick={() => setFiles(files.filter((_,j) => j !== i))}>
            <Ink name="image"/>{f.name}<Ink name="close" size={14}/></button>)}</div>
          <div className="wb-actions">
            <span><Ink name="archive" size={15}/>收件箱</span>
            <small>Ctrl + Enter</small>
            <button ref={saveButton} className="wb-blue" disabled={disabled || (!text.trim() && !files.length)} onClick={() => void commit()}>保存</button>
          </div>
        </section>
      </div>
      <div className="wb-columns" data-agenda={agenda || undefined}>
        <div className="wb-list-header">
          <div className="wb-books">
            {Array.from(books, ([path, count]) =>
              <button key={path} onClick={() => go({kind:'volume', value:path})}>
                <Ink name={path === inbox ? 'import' : 'book'} size={15}/><span>{path}</span><small>{count}</small>
              </button>)}
          </div>
          <div className="wb-tabs">
            {['最近编辑', '收藏', '收件箱'].map(name =>
              <button key={name} aria-pressed={!agenda && filter === name} onClick={() => { setAgenda(false); setFilter(name) }}>{name}</button>)}
            <button className="wb-agenda" aria-pressed={agenda} onClick={() => setAgenda(true)}>待办</button>
            <button onClick={() => go(filter === '收件箱' ? {kind:'volume', value: inbox} : {kind: filter === '收藏' ? 'star' : 'recent'})}>
              全部<Ink name="right" size={12}/>
            </button>
          </div>
        </div>
        <section className="wb-recent">
          <div className="wb-head"><span>名称</span><span>笔记本</span>
            <button aria-label={ascending ? '按最新编辑排序' : '按最早编辑排序'} onClick={() => setAscending(!ascending)}>
              编辑时间<Ink name="up" size={12} style={{ transform: ascending ? undefined : 'rotate(180deg)' }}/>
            </button>
          </div>
          <div className="wb-list" key={filter + ascending} role="region" aria-label={filter + '列表'} tabIndex={0}>
            {visible.map(n => <button key={n.id} className="wb-row" onClick={() => open(n.id)}>
              <span><DocumentIcon/><strong title={n.title}>{n.title}</strong>
                {n.pinned && <Ink name="star" fill="currentColor" size={13}/>}</span>
              <small title={volume(n)}><Ink name={volume(n) === inbox ? 'archive' : 'folder'} size={14}/><span>{volume(n)}</span></small>
              <time title={new Date(n.updatedAt).toLocaleString()} dateTime={n.updatedAt}>{age(n.updatedAt, now)}</time>
            </button>)}
            {!visible.length && <p>{filter === '收藏' ? '暂无收藏' : filter === '收件箱' ? '收件箱为空' : '暂无笔记'}</p>}
          </div>
        </section>
        <div className="wb-side">
          <section className="wb-planner">
            <h2>{day === today ? '今天待办' : day.slice(0,4) === today.slice(0,4) ? (date.getMonth()+1) + '月' + date.getDate() + '日待办' : day}
              {!!tasks.length && <small className="wb-progress" aria-label={'完成 ' + done + '/' + tasks.length}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" strokeWidth="2.5" aria-hidden="true">
                  <circle cx="8" cy="8" r="6" stroke="var(--rule)"/>
                  <circle cx="8" cy="8" r="6" stroke={done === tasks.length ? '#25ab80' : '#4984f6'} pathLength="100" strokeDasharray={100*done/tasks.length + ' 100'} transform="rotate(-90 8 8)"/>
                </svg>{done} / {tasks.length}
              </small>}
              <TaskCalendar day={day} today={today} disabled={saving} marked={checklistDays} choose={selectDay}/>
              {entry && <button className="wb-link" title="打开清单" aria-label="打开清单" onClick={() => open(entry.id)}><Ink name="right" size={16}/></button>}
              {day !== today && <button disabled={saving} onClick={() => setSelected(undefined)}>今天</button>}
            </h2>
            <div className="wb-week">
              {week.map(d => <button key={d.key} aria-label={d.key} aria-pressed={day === d.key}
                data-marked={checklistDays.has(d.key) || undefined} aria-current={today === d.key ? 'date' : undefined} disabled={saving}
                title={d.key}
                onClick={() => selectDay(d.key)}>
                {d.label}<span>{d.number}</span>
              </button>)}
            </div>
            {locked ? <button onClick={() => open(entry.id)}>打开原笔记编辑</button> : failure ?
              <button onClick={() => setRetry(n => n + 1)}>{failure}</button> : <>
              <div className="wb-tasks" key={day}>
              {tasks.map(t => <label key={t.i}><input type="checkbox" checked={t.done} disabled={disabled || !current} onChange={() => void commit(t.i)}/>
                <span>{t.text}</span></label>)}
              </div>
              <form onSubmit={e => {e.preventDefault(); void commit('add')}}>
                <Ink name="plus" size={16}/><input placeholder="添加待办" aria-label="添加待办" value={task} disabled={saving || (!!entry && !current)} onChange={e => setTask(e.target.value)}/>
                {task.trim() && <button disabled={disabled}>添加</button>}
              </form>

            </>}
          </section>
          {!!slides.length && <section className="wb-review" aria-label="值得重温" aria-roledescription="轮播">
            <h2>
              值得重温
              {pool.length > 1 && (
                <button type="button" onClick={rotateReview}>
                  <Ink name="refresh" size={15}/>换一换
                  <i className="wb-timer" aria-hidden="true" key={offset}
                    onAnimationEnd={rotateReview}/>
                </button>
              )}
            </h2>
            <div className="wb-slide" data-fading={fading || undefined}>
              {slides.map(revisit => (
                <button key={revisit.id} className="wb-excerpt" onClick={() => open(revisit.id)}>
                  <small className="wb-source">
                    <Ink name="book" size={14}/>
                    <span title={volume(revisit)}>{volume(revisit)}</span>
                  </small>
                  <strong>{revisit.title}</strong>
                  <span>{revisit.summary.replace(/[#*_`>]+/g,'').trim() || '暂无摘要'}</span>
                  <small className="wb-meta">
                    {age(revisit.updatedAt, now)}编辑
                    {revisit.pinned && <b>已收藏</b>}
                  </small>
                </button>
              ))}
            </div>
          </section>}
        </div>
      </div>
    </div>
  </div>
}
