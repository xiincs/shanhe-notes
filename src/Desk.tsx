import { brand } from './config'
import { ComparePane } from './ComparePane'
import Workbench, { startsOnWorkbench } from './Workbench'
import { isImage } from './image'
import ShareDialog, { type ShareTarget } from './ShareDialog'
import { detailsStart, revealSection } from './details'
import type { PrintJob } from './PrintCopy'
import { matchLanguages } from './codeLanguages'
import { formatSelection } from './inlineFormat'
import { formatLines, fencedBlock } from './blockEdit'
import type { LocalDirectory } from './localFolder'
import { libraryWindow, localFiles } from './mode'
import { PageBar, SidebarPanels } from './Workspace'
import ContextMenu from './ContextMenu'
import { Loading } from './Loading'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Ink, LogIn, Lock, LoaderCircle, type Glyph } from './Ink'
import Tree, { type TreeHandle } from './Tree'
import LocalTree from './LocalTree'
import { notePayload, saveTreeChange, type TreeChange, type TreeKey } from './treeModel'
import {
  IndexPage,
  volume,
  labels,
  sections,
  pathsOf,
  prefix,
  inbox,
  parentOf,
  rebase,
  within,
  validPath,
  type Place,
} from './Volumes'

import { EcosystemSwitcher } from './EcosystemNav'
import { useLocation } from './router'
import type { SelectionMenu, WriterHandle } from './Writer'
const Writer = lazy(() => import('./Writer'))
import { ApiError, api, webApi, dateLabel, safeAvatar, useFetch, type Note, type Session, type Visibility } from './data'
import { useApp } from './app-context'
import { navigate } from './router'
import { ask, askDelete, askPurge, askUnsaved } from './ConfirmDialog'
import { lazy, Suspense } from 'react'
const Markdown = lazy(() => import('./Markdown'))
const PrintCopy = lazy(() => import('./PrintCopy'))
import LinkPicker from './LinkPicker'
import { cloud, device, packaged, storageKey } from './mode'
import { connect, logoutDevice, site, sync, syncStatus } from './sync'
import Outline, { useDocumentStats } from './Outline'
import { Appearance, useAppearance } from './Appearance'
import { flushSync } from 'react-dom'
import { chooseFile, fileName, exportText, exportZip, exportLibrary, importFiles, storeImage, uploadPrivateCopy } from './transfer'

interface Draft {
  id: number | null
  title: string
  body: string
  path: string
  tags: string[]
  visibility: Visibility
  pinned: boolean
}

const emptyDraft: Draft = {
  path: inbox,
  id: null,
  title: '',
  body: '',
  tags: [],
  visibility: 'private',
  pinned: false,
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const noBacklinks: NonNullable<Note['backlinks']> = []

// Headings are ordered by line (editor) or vertical position (reader).
function headingAt(count: number, reached: (index: number) => boolean) {
  let start = 0, end = count
  while (start + 1 < end) {
    const mid = Math.floor((start + end) / 2)
    if (reached(mid)) start = mid
    else end = mid
  }
  return start
}

function wordRange(body: string, start: number, end: number) {
  if (start !== end) return { start, end }
  const lineStart = start ? body.lastIndexOf('\n', start - 1) + 1 : 0
  const newline = body.indexOf('\n', start)
  const line = body.slice(lineStart, newline < 0 ? body.length : newline)
  const cursor = start - lineStart
  let distance = Infinity
  for (const word of words.segment(line)) {
    if (!word.isWordLike) continue
    const right = word.index + word.segment.length
    const gap = Math.max(word.index - cursor, cursor - right, 0)
    if (gap < distance) {
      start = lineStart + word.index
      end = lineStart + right
      distance = gap
    }
    if (right >= cursor) break
  }
  return { start, end }
}

function LoginGate({ local, standalone, onSuccess }: { local: boolean; standalone: boolean; onSuccess: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api(standalone ? '/api/v1/auth/password' : '/api/v1/auth/local', { method: 'POST', body: JSON.stringify({ password }) })
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <div className="gate-card">
        <span className="gate-icon" aria-hidden="true">
          <Lock size={22} />
        </span>
        <h1>我的笔记</h1>
        {local || standalone ? (
          <>
            <p>{standalone ? '输入站长口令以管理笔记。' : '输入本机口令后，即可直接在正文中书写。'}</p>
            <form className="gate-form" onSubmit={submit}>
              <label>
                <span>{standalone ? '站长口令' : '本机口令'}</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  placeholder={standalone ? '请输入站长口令' : '本地预览默认 shanhe-notes-dev'}
                  autoFocus
                />
              </label>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className="button button--primary" disabled={busy || !password}>
                {busy ? '正在登录…' : '开始书写'}
              </button>
            </form>
          </>
        ) : (
          <>
            <p>使用统一身份登录后管理笔记。仅站长账号可进入。</p>
            <a className="button button--primary gate-button" href="/api/v1/auth/start?next=/admin">
              <LogIn size={16} aria-hidden="true" /> 使用统一身份登录
            </a>
          </>
        )}
      </div>
    </div>
  )
}

function previewWikiLinks(body: string, titles: Map<string, { id: number; title: string }>): string {
  let fence = ''
  return body
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart()
      if (fence) {
        if (trimmed.startsWith(fence)) fence = ''
        return line
      }
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        fence = trimmed.slice(0, 3)
        return line
      }
      const parts = line.split(/(`+[^`]*`+)/g)
      return parts
        .map((part) => {
          if (part.startsWith('`')) return part
          return part.replace(/\[\[([^\[\]\n]+?)\]\]/g, (whole, inner: string) => {
            const [rawTarget, rawAlias] = inner.split('|')
            const target = (rawTarget ?? '').trim()
            const alias = (rawAlias ?? '').trim() || target
            const match = titles.get(target.toLowerCase())
            return match ? `[${alias}](/notes/${match.id})` : whole
          })
        })
        .join('')
    })
    .join('\n')
}

function placeFromUrl(pathname: string, search: string): Place | null {
  const kind = pathname.slice(1)
  if (pathname.startsWith('/tags/')) {
    try {
      return { kind: 'tags', value: decodeURIComponent(pathname.slice(6)) }
    } catch {
      return { kind: 'tags' }
    }
  }
  return ['workbench', 'all', 'recent', 'star', 'tags', 'volume', 'trash'].includes(kind)
    ? { kind: kind as Place['kind'], value: new URLSearchParams(search).get('path') || undefined }
    : null
}
function LanguageInput({ value, change }: { value: string; change: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(-1)
  const query = value.trim().toLowerCase()
  const matches = matchLanguages(query)
  const visible = open && matches.length > 0
  function choose(name: string) {
    change(name)
    setOpen(false)
    setIndex(-1)
  }
  return (
    <div className="code-language">
      <label htmlFor="language-name">语言（可选）</label>
      <input id="language-name" autoFocus autoComplete="off" spellCheck={false} role="combobox"
        aria-autocomplete="list" aria-expanded={visible} aria-controls="code-languages"
        aria-activedescendant={visible && index >= 0 ? `lang-${index}` : undefined}
        value={value} placeholder="留空使用纯文本" maxLength={40} pattern="[a-zA-Z0-9_+#.\-]+"
        title="请输入语言名称，如 python 或 c++"
        onBlur={() => setOpen(false)} onClick={() => setOpen(true)}
        onChange={e => {
          change(e.target.value)
          setIndex(-1)
          setOpen(true)
          document.getElementById('code-languages')?.scrollTo(0, 0)
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!matches.length) return
            e.preventDefault()
            const next = e.key === 'ArrowDown' ? (index + 1) % matches.length :
              index <= 0 ? matches.length - 1 : index - 1
            setOpen(true)
            setIndex(next)
            requestAnimationFrame(() => document.getElementById(`lang-${next}`)?.scrollIntoView({ block: 'nearest' }))
          } else if (visible && e.key === 'Escape') {
            e.preventDefault()
            setOpen(false)
            setIndex(-1)
          } else if (visible && (e.key === 'Enter' || e.key === 'Tab') && (index >= 0 || query)) {
            e.preventDefault()
            choose(matches[Math.max(index, 0)][0])
          }
        }} />
      <div id="code-languages" role="listbox" aria-label="代码语言" hidden={!visible}>
        {matches.map(([name, ...aliases], i) => (
          <div key={name} id={`lang-${i}`} role="option" aria-selected={index === i || (index < 0 && !!query && i === 0)}
            onPointerDown={e => e.preventDefault()} onClick={() => choose(name)}>
            {name}<small>{aliases.join(' · ')}</small>
          </div>
        ))}
      </div>
    </div>
  )
}

type Corner = { row: number; col: number }

function TableGrid({ rows, cols, minRows, resize, anchor, setAnchor }: {
  rows: number
  cols: number
  minRows: number
  resize: (rows: number, cols: number) => void
  anchor: Corner | null
  setAnchor: (point: Corner | null) => void
}) {
  const [hover, setHover] = useState<Corner | null>(null)
  const end = hover || anchor
  const height = anchor && end ? end.row - anchor.row + 1 : rows
  const width = anchor && end ? end.col - anchor.col + 1 : cols
  const valid = height >= minRows && width >= 1
  return (
    <div className="table-picker">
      <div className="table-size" aria-live="polite">
        <strong>{valid ? `${height} 行 × ${width} 列` : `至少 ${minRows} 行，向右下方选择`}</strong>
        {anchor && <button type="button" onClick={() => setAnchor(null)}>重选起点</button>}
      </div>
      <div className="table-grid" role="group" aria-label="选择表格尺寸"
        onPointerLeave={() => setHover(null)}>
        {Array.from({ length: 100 }, (_, i) => {
          const row = Math.floor(i / 10), col = i % 10
          const top = anchor?.row ?? 0, left = anchor?.col ?? 0
          const inside = row >= top && row < top + height && col >= left && col < left + width
          return <button key={i} type="button" aria-label={`第 ${row + 1} 行第 ${col + 1} 列`}
            data-inside={inside} data-anchor={!!anchor && row === top && col === left}
            onPointerEnter={() => setHover({ row, col })}
            onFocus={() => setHover({ row, col })}
            onClick={() => {
              if (!anchor || row < top || col < left) {
                setAnchor({ row, col })
                setHover({ row, col })
              } else if (row - top + 1 >= minRows) {
                resize(row - top + 1, col - left + 1)
                setAnchor(null)
              }
            }} />
        })}
      </div>
      <p>{anchor ? '再点右下角确定尺寸，行数包含表头。' : '依次点击左上角和右下角选择尺寸。行数包含表头。'}</p>
    </div>
  )
}

export function editorCommands(textareaRef: { current: WriterHandle | null }, draft: { body: string } | null) {
  function setBody(next: string, start: number, end: number) {
    textareaRef.current?.replace(next, start, end)
  }

  function wrap(prefix: string, suffix: string) {
    const element = textareaRef.current
    if (!element || !draft) return
    const { body } = draft
    let { start, end } = wordRange(body, element.selectionStart, element.selectionEnd)
    if (prefix !== '`' && body.slice(start, end).includes('\n')) {
      const next = formatSelection(body, start, end, prefix, suffix)
      setBody(next.body, next.start, next.end)
      return
    }
    if (
      end - start >= prefix.length + suffix.length &&
      body.startsWith(prefix, start) &&
      body.startsWith(suffix, end - suffix.length)
    ) {
      start += prefix.length
      end -= suffix.length
    }
    const left = body.slice(0, start)
    const right = body.slice(end)
    // A pair of stars belongs to bold. Only odd runs also contain italic.
    const canUnwrap =
      prefix !== '*' ||
      ((left.match(/\*+$/)?.[0].length ?? 0) % 2 === 1 && (right.match(/^\*+/)?.[0].length ?? 0) % 2 === 1)
    if (canUnwrap && left.endsWith(prefix) && right.startsWith(suffix)) {
      setBody(
        draft.body.slice(0, start - prefix.length) +
          draft.body.slice(start, end) +
          draft.body.slice(end + suffix.length),
        start - prefix.length,
        end - prefix.length,
      )
      return
    }
    const selected = draft.body.slice(start, end)
    const next = draft.body.slice(0, start) + prefix + selected + suffix + draft.body.slice(end)
    setBody(next, start + prefix.length, start + prefix.length + selected.length)
  }

  function prefixLine(prefix: string) {
    const element = textareaRef.current
    if (!element || !draft) return
    const change = formatLines(draft.body, element.selectionStart, element.selectionEnd, prefix)
    setBody(change.body, change.start, change.end)
  }

  function format(key: string) {
    if (key === 'b') wrap('**', '**')
    else if (key === 'i') wrap('*', '*')
    else prefixLine('#'.repeat(Number(key)) + ' ')
  }
  return { setBody, wrap, prefixLine, format }
}

export function IconButton({
  name,
  label,
  action,
  active,
  disabled,
}: {
  name: Glyph
  label: string
  action: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={'mini ' + (active ? 'lit' : '')}
      data-opener={
        name === 'more' ? 'meta' : name === 'format' ? 'insert' : name === 'type' ? 'appearance' : undefined
      }
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={action}
    >
      <Ink name={name} fill={active && name === 'star' ? 'currentColor' : 'none'} />
    </button>
  )
}
const phoneLayout = matchMedia('(max-width: 919px) and (pointer: coarse)')
function watchPhoneLayout(update: () => void) {
  phoneLayout.addEventListener('change', update)
  return () => phoneLayout.removeEventListener('change', update)
}

export default function Desk({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const { session, refreshSession, openSearch } = useApp()
  const phone = useSyncExternalStore(watchPhoneLayout, () => phoneLayout.matches)
  const owner = Boolean(session?.owner)
  const loc = useLocation()
  const route = placeFromUrl(loc.pathname, loc.search)
  const canUseWorkbench = owner && !localFiles
  const captureSave = useRef<HTMLButtonElement>(null)
  const [capture, setCapture] = useState({ text: '', files: [] as File[], drafts: new Map<string, string>() })
  const destination = (route?.kind === 'workbench' || route?.kind === 'trash') && !canUseWorkbench ? null : route
  const [login, setLogin] = useState(!owner && loc.pathname === '/admin')
  const [sharing, setSharing] = useState<ShareTarget>()
  const canShare = owner && (!device || cloud)
  const [extras, setExtras] = useState<string[]>(() => {
    try {
      return owner ? JSON.parse(localStorage.getItem(storageKey('books')) || '[]') : []
    } catch {
      return []
    }
  })
  const [study, setStudy] = useState(false)
  const [toc, setToc] = useState(() => {
    try {
      return !localFiles && localStorage.getItem('shanhe:sidebar') !== 'files'
    } catch {
      return true
    }
  })
  const appearance = useAppearance()
  const [railWidth, setRailWidth] = useState(() => {
    try {
      return Number(localStorage.getItem('shanhe:rail')) || 0
    } catch {
      return 0
    }
  })
  function resizeRail(value: number) {
    const width = value ? Math.min(460, Math.max(215, value)) : 0
    setRailWidth(width)
    try {
      localStorage.setItem('shanhe:rail', String(width))
    } catch {}
  }
  const sheet = useRef<HTMLElement>(null)
  const [block, setBlock] = useState({ from: 0, value: '', text: '' })
  const [printing, setPrinting] = useState<PrintJob>()
  function exportPdf(system = false) {
    if (!draft || printing) return
    const name = fileName(draft.title) + '.pdf'
    const direct = !system && !window.chrome?.webview && (window.ShanheFiles || window.showSaveFilePicker)
    const target = direct ? chooseFile(name) : undefined
    void target?.catch(() => {})
    setPrinting({ name, title: draft.title, body: previewWikiLinks(draft.body, titles), target })
  }
  const printRef = useRef(exportPdf)
  printRef.current = exportPdf
  const [transferring, setTransferring] = useState(false)
  const [importStatus, setImportStatus] = useState('')
  function changeTab(outline: boolean) {
    setToc(outline)
    try {
      localStorage.setItem('shanhe:sidebar', outline ? 'outline' : 'files')
    } catch {}
  }
  function toggleOutline() {
    const visible = innerWidth < 920 ? panel === 'list' : !folded
    changeTab(!visible || !toc)
    if (innerWidth < 920) setPanel('list')
    else setFolded(false)
  }
  const [source, setSource] = useState(false)
  const [reading, setReading] = useState(false)
  function setReadingMode(next: boolean) {
    setReading(next)
    if (next) {
      setSource(false)
      setFloating(null)
      setPanel((p) => (p === 'appearance' || p === 'account' ? p : null))
    }
  }
  const [zen, setZen] = useState(false)
  const [floating, setFloating] = useState<SelectionMenu | null>(null)
  const treeRef = useRef<TreeHandle>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const [activeLine, setActiveLine] = useState(0)
  const list = useFetch<{ notes: Note[]; total: number; directory?: LocalDirectory }>('/api/v1/notes')
  const directory = list.data?.directory
  const notes = list.data?.notes ?? []
  const paths = useMemo(
    () => (localFiles ? directory?.folders ?? [] : pathsOf(notes, extras)),
    [list.data, extras, localFiles],
  )
  const [caret, setCaret] = useState({ line: 1, column: 1 })
  const [trail, setTrail] = useState<number[]>([])
  const [future, setFuture] = useState<number[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState(new Map<number, {
    draft: Draft
    base: Draft | null
    meta: typeof meta
    conflict: boolean
    privateBase: boolean
  }>())
  const unsaved = new Set(pending.keys())
  if (dirty && draft?.id) unsaved.add(draft.id)
  const hasChanges = dirty || pending.size > 0
  // Keep the editor mounted and visible until the user approves the route.
  const place = dirty ? null : destination
  const savedDraft = useRef<Draft | null>(null)
  useEffect(() => {
    if (!dirty) savedDraft.current = draft
  }, [draft, dirty])
  const [loadingNote, setLoadingNote] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [copying, setCopying] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tagInput, setTagInput] = useState('')

  const [meta, setMeta] = useState<{ createdAt: string; updatedAt: string } | null>(null)

  const textareaRef = useRef<WriterHandle>(null)
  const [linkSelection, setLinkSelection] = useState({ from: 0, to: 0, wiki: false })
  const [panel, setPanel] = useState<
    'link' | 'list' | 'meta' | 'insert' | 'account' | 'appearance' | 'block' | 'table' | 'code' | null
  >(null)
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem('shanhe:folded') === 'yes'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('shanhe:folded', folded ? 'yes' : 'no')
    } catch {}
  }, [folded])
  const [conflict, setConflict] = useState(false)
  const [generation, resetEditor] = useState(0)
  const syncedScroll = useRef<{ id: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const saved = syncedScroll.current
    syncedScroll.current = null
    const container = sheet.current
    if (!saved || saved.id !== draft?.id || !container) return
    container.scrollTop = saved.top
    // Wait for the editor to measure the newly mounted document.
    const frame = requestAnimationFrame(() => {
      if (container.scrollTop === 0) container.scrollTop = saved.top
    })
    return () => cancelAnimationFrame(frame)
  }, [generation, draft?.id])
  const importRef = useRef<HTMLInputElement>(null)
  const win = packaged && window.chrome?.webview
  function pickFiles() {
    if (localFiles) return setError("请从资源管理器打开本地文件。")
    if (win) win.postMessage('open')
    else importRef.current?.click()
  }
  const edits = useRef(0)
  const [composing, setComposing] = useState(false)
  const [syncLabel, setSyncLabel] = useState(syncStatus)
  const [code, setCode] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [accountError, setAccountError] = useState('')
  const [online, setOnline] = useState(device || navigator.onLine)
  const [privateBase, setPrivateBase] = useState(true)
  const { outline, chars } = useDocumentStats(draft?.body ?? '', generation)
  const room = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = room.current
    if (!root) return
    function stopSideways(event: WheelEvent) {
      if (!event.deltaX || event.ctrlKey) return
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      if (event.target instanceof Element && event.target.closest('select,input[type=range]')) return
      event.preventDefault()
    }
    root.addEventListener('wheel', stopSideways, {passive:false})
    return () => root.removeEventListener('wheel', stopSideways)
  }, [!!draft, !!place])
  const [panes, setPanes] = useState([1])
  const nextPane = useRef(2)
  const backup = () => (device && !localFiles ? localStorage : sessionStorage)
  useEffect(() => {
    if (localFiles) window.chrome?.webview?.postMessage(dirty ? 'local:dirty' : 'local:clean')
  }, [dirty, draft?.id])
  const draftKey = storageKey('tab:') + (draft?.id ?? 'new')
  const [recovery, setRecovery] = useState<Draft | null>(null)
  useEffect(() => {
    if (!owner || !draft || dirty) return
    try {
      const text = backup().getItem(draftKey)
      setRecovery(text ? { path: draft.path, ...JSON.parse(text) } : null)
    } catch {
      setRecovery(null)
    }
  }, [draftKey, !!draft, dirty])
  useEffect(() => {
    if (!draft || !dirty || recovery) return
    function persist() {
      try { backup().setItem(draftKey, JSON.stringify(draft)) } catch {}
    }
    if (draft.body.length < 12000) return persist()
    const timer = setTimeout(persist, 120)
    window.addEventListener('pagehide', persist)
    document.addEventListener('visibilitychange', persist)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', persist)
      document.removeEventListener('visibilitychange', persist)
    }
  }, [draft, dirty, draftKey])
  function clearBackup() {
    try {
      backup().removeItem(draftKey)
    } catch {}
    setRecovery(null)
  }
  function blankDocument(path = inbox): Draft {
    const names = new Set(notes.map((note) => note.title.trim().toLowerCase()))
    let title = '未命名笔记'
    for (let i = 2; names.has(title); i++) title = '未命名笔记 ' + i
    return { ...emptyDraft, path, title }
  }

  function newDocument(source: Draft, changed: boolean) {
    setDraft(source)
    setPrivateBase(true)
    setMeta(null)
    setDirty(changed)
    setError('')
    setConflict(false)
    resetEditor((v) => v + 1)
    setSource(false)
    setReading(false)
    setFloating(null)
    setActiveLine(0)
    setCaret({ line: 1, column: 1 })
    setPanel(null)
    setTagInput('')
    setRecovery(null)
    setZen(false)
    navigate('/admin?new=1')
    requestAnimationFrame(() => titleRef.current?.select())
  }
  function copyDraft(source: Draft) {
    clearBackup()
    newDocument(
      {
        ...source,
        id: null,
        visibility: 'private',
        pinned: false,
        title: (source.title.slice(0, 110) + ' 副本').trim(),
      },
      true,
    )
  }
  async function transfer(run: () => Promise<void>) {
    if (transferring) return
    setTransferring(true)
    try {
      await run()
    } catch (err) {
      setError(err instanceof Error ? err.message : '处理文件失败')
    } finally {
      setTransferring(false)
    }
  }
  async function importNote(files: File[], target = contextPath) {
    if (localFiles) return setError("本地模式不导入笔记库。")
    if (!owner || !files.length || busy || recovery) return
    if (
      (!device || cloud) &&
      (files.length > 1 || files.some((f) => /\.zip$/i.test(f.name))) &&
      !await ask('发送到在线笔记库？', '当前为在线笔记库，导入会将内容和引用的图片发送到笔记服务。确认继续吗？', '继续')
    )
      return
    if (!(await canSwitch())) return
    setPanel(null)
    setImportStatus('')
    setLoadingNote(true)
    let completed = 0
    try {
      const { docs, missing } = await importFiles(
        files,
        target,
        notes.map((n) => n.title),
      )
      if (
        docs.length > 1 &&
        !await ask('导入笔记？', '将新增 ' + docs.length + ' 篇私密笔记，同名文件会自动编号。确认导入吗？', '导入')
      )
        return
      for (const item of docs.slice(1)) {
        if (!session?.notebooks) throw new Error('批量导入需要更新笔记服务')
        const { path, ...fields } = item
        await api('/api/v1/admin/notes', {
          method: 'POST',
          body: JSON.stringify({ ...fields, notebook: path, visibility: 'private' }),
        })
        completed++
      }
      if (dirty) clearBackup()
      newDocument({ ...emptyDraft, ...docs[0] }, true)
      if (missing)
        setImportStatus(
          '有 ' + missing + ' 张本地图片未匹配，原路径已保留。可将文档和图片目录一起打包为 ZIP 再导入。',
        )
      else toast('已导入 ' + docs.length + ' 篇笔记')
    } catch (err) {
      setError(
        (completed ? '已保存 ' + completed + ' 篇。' : '') +
          (err instanceof Error ? err.message : '读取文件失败'),
      )
    } finally {
      if (completed) list.reload()
      setLoadingNote(false)
    }
  }
  const importHandler = useRef(importNote)
  importHandler.current = importNote
  useEffect(() => {
    if (!win || (!draft && !place) || loadingNote) return
    function receive(event: MessageEvent) {
      if (!Array.isArray(event.data)) return
      void importHandler.current(
        event.data.map(({ name, content, type }) => {
          const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
          const file = new File([bytes], name.split('/').pop(), { type })
          Object.defineProperty(file, 'webkitRelativePath', { value: name })
          return file
        }),
      )
    }
    win.addEventListener('message', receive)
    win.postMessage('ready')
    return () => win.removeEventListener('message', receive)
  }, [win, !!draft, loadingNote])
  const fileRef = useRef<HTMLInputElement>(null)
  const noticeTimer = useRef<number>(undefined)
  const initialised = useRef(false)

  const toast = useCallback((message: string) => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2000)
  }, [])
  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  function edit(patch: Partial<Draft>) {
    if (!owner || reading) return
    edits.current++
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous))
    setDirty(true)
    setError('')
  }

  const leaving = useRef(false)
  async function confirmLeave() {
    if (saving || uploading || loadingNote || composing) return false
    if (!dirty) return true
    const choice = await askUnsaved()
    if (choice === 'confirm') return !!(await save())
    return choice === 'discard'
  }

  useEffect(() => {
    if (!cloud) return
    const update = () => setSyncLabel(syncStatus)
    const pulled = () => list.reload()
    const cancelled = () => toast('其他设备已更新该笔记，已取消离线删除。')
    const notify = () => toast('多端编辑冲突，已将本机改动另存为私密副本。')
    const refresh = () => {
      if (!document.hidden) void sync()
    }
    window.addEventListener('shanhe-status', update)
    window.addEventListener('shanhe-pull', pulled)
    window.addEventListener('shanhe-conflict', notify)
    window.addEventListener('shanhe-delete-conflict', cancelled)
    const onCopy = (event: StorageEvent) => {
      if (event.key === 'shanhe:private-copy') void sync()
    }
    window.addEventListener('storage', onCopy)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = setInterval(refresh, 30000)
    refresh()
    return () => {
      clearInterval(timer)
      window.removeEventListener('shanhe-status', update)
      window.removeEventListener('shanhe-pull', pulled)
      window.removeEventListener('shanhe-conflict', notify)
      window.removeEventListener('shanhe-delete-conflict', cancelled)
      window.removeEventListener('storage', onCopy)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [list.reload, toast])

  async function switchLibrary() {
    if (loadingNote || uploading || saving || recovery || conflict || composing) {
      setAccountError('请先完成编辑或处理冲突')
      return
    }
    if (dirty && !(await save())) {
      setAccountError('请先保存笔记')
      return
    }
    localStorage.setItem('shanhe:library', cloud ? 'local' : 'owner')
    location.replace('/index.html')
  }

  useEffect(() => {
    if (win) win.postMessage(cloud || libraryWindow ? 'library-active' : 'library-inactive')
  }, [win])
  const pendingLibraryLogin = useRef(libraryWindow && !cloud)
  useEffect(() => {
    if (pendingLibraryLogin.current && draft) {
      pendingLibraryLogin.current = false
      setPanel('account')
    }
  }, [draft])
  function openLibrary() {
    if (libraryWindow && !cloud) setPanel('account')
    else if (win) win.postMessage('library')
    else if (!packaged) window.open('/admin', '_blank', 'noopener,noreferrer')
    else if (localStorage.getItem('shanhe:session')) void switchLibrary()
    else setPanel('account')
  }
  async function uploadCurrent() {
    if (!draft || busy || recovery || composing || !device || cloud) return
    setPanel(null)
    setError('')
    try {
      const connected = packaged ? !!localStorage.getItem('shanhe:session') : (await webApi<Session>('/api/v1/me', { signal: AbortSignal.timeout(8000) })).owner
      if (!connected) {
        if (await ask('请先连接知识库', '打开知识库并登录站长账号，然后回到这里上传。', '打开知识库')) openLibrary()
        return
      }
      if (!await ask('上传到知识库？', '将《' + draft.title + '》和引用的本机图片上传到在线收件箱，保存为私密副本。同名笔记会自动编号。', '上传')) return
      setCopying(true)
      const saved = await uploadPrivateCopy(draft)
      if (packaged) {
        try { localStorage.setItem('shanhe:private-copy', String(Date.now())) }
        catch { /* The library also refreshes periodically. */ }
      }
      toast('已上传私密副本《' + saved.title + '》')
    } catch (err) {
      toast(err instanceof Error ? err.message : '上传失败')
    } finally { setCopying(false) }
  }

  async function changeAccount(exit: boolean) {
    if (localFiles) return
    if (connecting || saving || uploading || loadingNote || composing || recovery || conflict) {
      setAccountError('请先完成当前编辑或处理冲突')
      return
    }
    setAccountError('')
    setConnecting(true)
    try {
      if (dirty && !(await save())) {
        setAccountError('请先保存当前笔记')
        return
      }
      if (exit) await logoutDevice()
      else await connect(code)
    } catch (e) {
      setAccountError(
        e instanceof ApiError || (e instanceof Error && e.name === 'Error')
          ? e.message
          : '连接失败，请检查网络后重试',
      )
    } finally {
      setConnecting(false)
    }
  }

  async function canSwitch(switchFile = false) {
    if (copying || saving || uploading || loadingNote) return false
    if (switchFile && (localFiles || (draft?.id && owner))) return !composing && !recovery
    if (localFiles && pending.size) {
      toast('请先保存文件树中标记的修改')
      return false
    }
    if (localFiles && dirty) return !!(await save())
    if (
      dirty &&
      draft?.title.trim() &&
      draft.visibility === 'private' &&
      privateBase &&
      online &&
      !conflict &&
      !composing
    ) {
      return await save()
    }
    return confirmLeave()
  }

  // Folder, tag and library routes can also arrive through browser history.
  const savingForRoute = useRef<typeof loc | null>(null)
  useEffect(() => {
    if (!destination || !dirty || !draft || saving) return
    const current = draft
    const revision = edits.current
    let active = true
    function stay() {
      navigate(current.id ? '/notes/' + current.id : '/admin?new=1', { replace: true })
    }
    async function leaveEditor() {
      if (savingForRoute.current === loc || copying || uploading || loadingNote || composing) return stay()
      const choice = await askUnsaved()
      if (!active) return
      if (choice === 'cancel' || revision !== edits.current) return stay()
      if (choice === 'confirm') {
        savingForRoute.current = loc
        if (!(await saveRef.current()) && active) stay()
        return
      }
      clearBackup()
      setDraft(savedDraft.current ?? blankDocument(current.path))
      resetEditor(v => v + 1)
      setDirty(false)
      setConflict(false)
      setError('')
    }
    void leaveEditor()
    return () => { active = false }
  }, [loc, dirty, saving])

  async function browseFolder(command: 'restore-file' | 'trash-file' | 'undo-save' | 'pick' | 'parent' | `child:${number}`) {
    if (busy || composing || recovery || !(await canSwitch())) return
    setLoadingNote(true)
    try {
      const { changeDirectory } = await import('./localFolder')
      if (command === 'undo-save' && !confirm('恢复上一次保存之前的文件内容？')) return
      if (command === 'trash-file' && !confirm('将当前文件移到同目录的 .notes-trash 文件夹？')) return
      const next = await changeDirectory(command)
      if (!next) return
      setDraft(null)
      setMeta(null)
      setError('')
      setConflict(false)
      setTrail([])
      setFuture([])
      setPanel(innerWidth < 920 ? 'list' : null)
      setToc(false)
      setFolded(false)
      setZen(false)
      list.setData(next)
      navigate('/index.html', { replace: true })
    } catch (err) {
      toast(err instanceof Error ? err.message : '无法打开文件夹')
    } finally {
      setLoadingNote(false)
    }
  }

  async function openNote(id: number, historyMode: 'push' | 'back' | 'forward' | 'route' = 'push') {
    if (draft?.id === id && !conflict) {
      setPanel(null)
      if (place || loc.pathname !== '/notes/' + id) navigate('/notes/' + id)
      return
    }
    if (!(await canSwitch(true))) {
      if (historyMode === 'route')
        navigate(draft?.id ? '/notes/' + draft.id : '/admin?new=1', { replace: true })
      return
    }
    setLoadingNote(true)
    setError('')
    try {
      const detail = await api<Note>(`/api/v1/notes/${id}?raw=1`)
      const cached = pending.get(id)
      const next = new Map(pending)
      next.delete(id)
      if (dirty && draft?.id && draft.id !== id) {
        next.set(draft.id, { draft, base: savedDraft.current, meta, conflict, privateBase })
        try { backup().setItem(draftKey, JSON.stringify(draft)) } catch {}
      } else if (dirty) clearBackup()
      setPending(next)
      if (draft?.id && draft.id !== id) {
        if (historyMode === 'back') {
          setTrail((t) => t.slice(0, -1))
          setFuture((t) => [...t, draft.id!])
        } else {
          setTrail((t) => [...t.slice(-50), draft.id!])
          setFuture((t) => (historyMode === 'forward' ? t.slice(0, -1) : []))
        }
      }
      setSource(false)
      setFloating(null)
      setActiveLine(0)
      setCaret({ line: 1, column: 1 })
      setPrivateBase(cached?.privateBase ?? detail.visibility === 'private')
      setPanel(null)
      setConflict(cached?.conflict ?? false)
      resetEditor((v) => v + 1)
      savedDraft.current = cached?.base ?? null
      setDraft(cached?.draft ?? {
        id: detail.id,
        title: detail.title,
        body: detail.body ?? '',
        path: volume(detail),
        tags: labels(detail.tags),
        visibility: detail.visibility,
        pinned: detail.pinned,
      })
      setMeta(cached?.meta ?? { createdAt: detail.createdAt, updatedAt: detail.updatedAt })
      setDirty(!!cached)
      setTagInput('')
      if (historyMode !== 'route') navigate('/notes/' + id)
      if (owner)
        try {
          localStorage.setItem(storageKey('last'), String(id))
        } catch {}
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取笔记失败')
      setCloseTarget(null)
      toast('读取笔记失败')
    } finally {
      setLoadingNote(false)
    }
  }

  async function startNew(path = inbox) {
    if (localFiles) return setError('请在当前目录创建 Markdown 文件后刷新。')
    if (!owner) {
      setPanel(null)
      setLogin(true)
      return
    }
    if (!(await canSwitch())) return
    if (!draft?.id && recovery) return
    if (dirty) clearBackup()
    newDocument(blankDocument(path), false)
  }

  const openNoteRef = useRef(openNote)
  openNoteRef.current = openNote

  // The local reader always lands on a document when a folder is opened or switched.
  const autoFile = useRef(0)
  useEffect(() => {
    if (!localFiles || !list.data || !directory) return
    if (destination || draft || loadingNote) return
    if (!directory.selected || autoFile.current === directory.selected) return
    autoFile.current = directory.selected
    void openNoteRef.current(directory.selected, 'route')
  }, [localFiles, !!list.data, directory?.folder, directory?.selected, !!draft, !!destination, loadingNote])

  useEffect(() => {
    if (!list.data) return
    const params = new URLSearchParams(loc.search)
    if (localFiles && !initialised.current && !destination) {
      initialised.current = true
      if (!directory?.selected) {
        if (innerWidth < 920) setPanel('list')
        else setFolded(false)
      }
      return
    }
    const requested = loc.pathname.startsWith('/notes/')
      ? Number(loc.pathname.slice(7))
      : Number(params.get('note'))
    if (requested && requested !== draft?.id) {
      if (!notes.some((n) => n.id === requested)) {
        setError('此笔记不存在或无权查看')
        return
      }
      initialised.current = true
      void openNoteRef.current(requested, 'route')
      return
    }
    if (destination) {
      initialised.current = true
      return
    }
    if (!initialised.current && canUseWorkbench && !loc.search &&
        ['/', '/index.html', '/admin'].includes(loc.pathname) && startsOnWorkbench()) {
      // Keep unsaved editor drafts reachable even with a custom start page.
      try {
        const last = localStorage.getItem(storageKey('last'))
        if (backup().getItem(storageKey('tab:new'))) {
          initialised.current = true
          setDraft(blankDocument())
          return
        }
        if (last && backup().getItem(storageKey('tab:') + last) && notes.some(n => n.id === Number(last))) {
          initialised.current = true
          void openNoteRef.current(Number(last), 'route')
          return
        }
      } catch { /* Storage is optional. */ }
      initialised.current = true
      navigate('/workbench', { replace: true })
      return
    }
    if (initialised.current && draft) {
      // A new account opens the empty offline cache before its first download.
      if (!cloud || draft.id || dirty || recovery || draft.body || !notes.length) return
    }
    initialised.current = true
    if (owner && params.get('new') === '1') {
      setDraft(blankDocument())
      return
    }
    let last = 0
    if (owner && !localFiles)
      try {
        if (device && localStorage.getItem(storageKey('tab:new'))) {
          setDraft(blankDocument())
          return
        }
        last = Number(localStorage.getItem(storageKey('last')))
      } catch {}
    if (localFiles) return
    const target = notes.find((n) => n.id === last) ?? notes[0]
    if (target) void openNoteRef.current(target.id, 'route')
    else if (owner) setDraft(blankDocument())
  }, [loc.pathname, loc.search, !!list.data, cloud && !!notes.length])

  async function save(snapshot = draft) {
    const draft = snapshot
    if (!owner || !draft || saving || uploading || loadingNote || conflict || recovery || composing) return
    const title = draft.title.trim()
    if (!title) {
      setError('请填写文件名')
      return
    }
    const revision = edits.current
    setSaving(true)
    setError('')
    const payload = notePayload(draft, draft.path, session?.notebooks)
    try {
      const saved = draft.id
        ? await api<Note>(`/api/v1/admin/notes/${draft.id}`, {
            method: 'PUT',
            headers: { 'If-Match': JSON.stringify(meta?.updatedAt) },
            body: JSON.stringify(payload),
          })
        : await api<Note>('/api/v1/admin/notes', { method: 'POST', body: JSON.stringify(payload) })
      if (list.data)
        list.setData({
          ...list.data,
          notes: [saved, ...list.data.notes.filter((n) => n.id !== saved.id)],
          total: list.data.total + (draft.id ? 0 : 1),
        })
      setPrivateBase(saved.visibility === 'private')
      setDraft(
        (current) =>
          current && {
            ...current,
            id: saved.id,
            ...(revision === edits.current ? { title: saved.title, tags: labels(saved.tags) } : {}),
          },
      )
      setMeta({ createdAt: saved.createdAt, updatedAt: saved.updatedAt })
      if (revision === edits.current) {
        clearBackup()
        setDirty(false)
      } else if (!draft.id) clearBackup()
      setConflict(false)
      if (!draft.id && loc.pathname === '/admin') navigate('/notes/' + saved.id, { replace: true })
      try {
        localStorage.setItem(storageKey('last'), String(saved.id))
      } catch {}
      list.reload()
      return revision === edits.current ? saved.id : undefined
    } catch (err) {
      if (err instanceof ApiError && [404, 412].includes(err.status)) setConflict(true)
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !localFiles) list.reload()
    }
    const network = () => {
      setOnline(device || navigator.onLine)
      if (navigator.onLine) {
        refresh()
        setError('')
      }
    }
    const t = device ? undefined : setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
    }
  }, [owner, list.reload])
  useEffect(() => {
    if (localFiles || !draft?.id || !meta || loadingNote || saving || list.loading || list.error || !list.data) return
    const latest = list.data.notes.find((n) => n.id === draft.id)
    if (!latest || latest.updatedAt !== meta.updatedAt) {
      if (latest && !cloud && latest.updatedAt < meta.updatedAt) return
      if ((!owner || (cloud && !dirty)) && !latest) {
        setDraft(null)
        setError(cloud ? '其他设备已删除这篇笔记' : '笔记已撤回')
        return
      }
      if (dirty || !latest) {
        setConflict(true)
        return
      }
      const id = draft.id
      let ignore = false
      api<Note>('/api/v1/notes/' + id + '?raw=1')
        .then((n) => {
          if (ignore) return
          setDraft({ ...n, path: volume(n), tags: labels(n.tags), body: n.body ?? '' })
          setMeta({ createdAt: n.createdAt, updatedAt: n.updatedAt })
          setPrivateBase(n.visibility === 'private')
          if (cloud && textareaRef.current) {
            textareaRef.current.applySyncedBody(n.body ?? '')
          } else if (draft.body !== (n.body ?? '')) {
            syncedScroll.current = { id, top: sheet.current?.scrollTop ?? 0 }
            resetEditor((v) => v + 1)
          }
          toast('已同步最新版本')
        })
        .catch(() => {})
      return () => {
        ignore = true
      }
    }
  }, [list.data, list.loading, list.error, draft?.id, meta, dirty, loadingNote, saving, toast])
  const [closing, setClosing] = useState(false)
  const [closeTarget, setCloseTarget] = useState<number | null>(null)
  useEffect(() => {
    if (
      localFiles ||
      !dirty ||
      !online ||
      !privateBase ||
      draft?.visibility !== 'private' ||
      !draft.title.trim() ||
      error ||
      conflict ||
      saving ||
      uploading ||
      loadingNote ||
      recovery ||
      composing
    )
      return
    if (destination || closing || closeTarget || leaving.current) return
    const timer = setTimeout(() => void saveRef.current(), device ? 650 : 1500)
    return () => clearTimeout(timer)
  }, [
    closing,
    closeTarget,
    draft,
    dirty,
    loc,
    online,
    privateBase,
    error,
    conflict,
    saving,
    uploading,
    loadingNote,
    recovery,
    composing,
  ])
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    const host = window.chrome?.webview
    if (!host) return
    async function requestClose({ data }: MessageEvent) {
      if (!data?.requestClose || closing || closeTarget || saving || uploading || composing || loadingNote) return
      if (copying) {
        toast('正在上传私密副本，请稍后关闭窗口')
        return
      }
      const revision = edits.current
      if (hasChanges) {
        setClosing(true)
        try {
          const choice = await askUnsaved(unsaved.size)
          if (choice === 'cancel' || revision !== edits.current) return
          if (choice === 'confirm') {
            if (dirty && !(await saveRef.current())) return
            if (pending.size) {
              setCloseTarget(pending.keys().next().value!)
              return
            }
          } else {
            if (dirty) clearBackup()
            for (const id of pending.keys()) {
              try { backup().removeItem(storageKey('tab:') + id) } catch {}
            }
          }
        } finally {
          setClosing(false)
        }
      }
      leaving.current = true
      host?.postMessage('close-approved')
    }
    host.addEventListener('message', requestClose)
    return () => host.removeEventListener('message', requestClose)
  }, [closing, closeTarget, pending, dirty, draft, draftKey, saving, uploading, copying, composing, loadingNote, toast])

  // Activate each file before saving so the native bridge checks its own original bytes.
  useEffect(() => {
    if (!closeTarget || loadingNote || saving || closing) return
    if (draft?.id !== closeTarget) {
      void openNoteRef.current(closeTarget)
      return
    }
    setCloseTarget(null)
    setClosing(true)
    void saveRef.current().then(saved => {
      if (!saved) return
      const next = pending.keys().next()
      if (!next.done) setCloseTarget(next.value)
      else {
        leaving.current = true
        window.chrome?.webview?.postMessage('close-approved')
      }
    }).finally(() => setClosing(false))
  }, [closeTarget, draft?.id, loadingNote, saving, closing])

  useEffect(() => {
    if (!owner) return
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || document.querySelector('.dialog,.search-layer')) return
      if ((event.ctrlKey || event.metaKey) && event.code === 'Slash') {
        event.preventDefault()
        if (!reading) setSource((v) => !v)
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault()
        if (innerWidth < 920) setPanel((p) => (p === 'list' ? null : 'list'))
        else setFolded((v) => !v)
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (place?.kind === 'workbench') {
          captureSave.current?.click()
        } else if (!reading && !place) void saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [owner, reading, place?.kind])

  useEffect(() => {
    if (!hasChanges && !uploading && !copying) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    const guard = async (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') || link.getAttribute('target') === '_blank' || link.getAttribute('href')?.startsWith('#'))
        return
      event.preventDefault()
      if (await confirmLeave()) {
        leaving.current = true
        clearBackup()
        window.removeEventListener('beforeunload', onBeforeUnload)
        window.location.assign(link.href)
      }
    }
    document.addEventListener('click', guard, true)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('click', guard, true)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [hasChanges, dirty, saving, uploading, copying, draftKey, draft, composing, loadingNote, conflict, recovery, meta])

  const binKey = storageKey('recycle')
  const [bin, setBin] = useState<Note[]>(() => {
    try {
      const cached = JSON.parse(localStorage.getItem(binKey) || '[]')
      return Array.isArray(cached) ? cached.filter(item => item && typeof item.body === 'string') : []
    } catch { return [] }
  })
  type Undo = TreeChange | {kind:'layout'; apply:() => void} | {kind:'books'; paths:string[]} | {kind:'copy'; id:number; version:string}
  const [history, setHistory] = useState<Undo[]>([])
  const inverse = history.at(-1)
  function remember(step: Undo) {
    setHistory(previous => [...previous.slice(-29), step])
  }
  async function undoFile() {
    if (!inverse || busy || saving || deleting) return
    if (inverse.kind === 'layout') {
      inverse.apply()
    } else if (inverse.kind === 'books') {
      setBooks(inverse.paths)
    } else if (inverse.kind === 'copy') {
      const copy = notes.find(n => n.id === inverse.id)
      if (!copy || copy.updatedAt !== inverse.version || unsaved.has(copy.id)) {
        toast('副本已变更，无法撤销复制')
        return
      }
      await remove(copy.id, true)
      return
    } else {
      if (inverse.kind === 'move' && typeof inverse.key === 'string' && paths.includes(inverse.path)) {
        toast('原位置已有同名笔记本')
        return
      }
      if (!await changeTree(inverse, true)) return
    }
    setHistory(previous => previous.slice(0, -1))
  }
  async function clearBinItem(item: Note) {
    if (!await askPurge(item.title)) return
    try { storeBin(bin.filter(n => n !== item)) }
    catch (err) { toast(err instanceof Error ? err.message : '无法清除副本') }
  }
  function storeBin(next: Note[]) {
    try {
      if (next.length) localStorage.setItem(binKey, JSON.stringify(next))
      else localStorage.removeItem(binKey)
    }
    catch { throw new Error('本机回收站空间不足，操作已中止，请先清理旧副本') }
    setBin(next)
  }
  async function restore(item: Note) {
    if (saving || deleting || !owner || localFiles) return
    setDeleting(true)
    try {
      const payload = notePayload(
        { ...item, visibility: 'private', tags: labels(item.tags), body: item.body ?? '' },
        volume(item), session?.notebooks,
      )
      await api('/api/v1/admin/notes', { method: 'POST', body: JSON.stringify(payload) })
      storeBin(bin.filter(n => n.id !== item.id))
      list.reload()
      toast('已恢复为私密笔记')
    } catch (e) { setError(e instanceof Error ? e.message : '恢复失败') }
    finally { setDeleting(false) }
  }
  async function remove(id = draft?.id, undoCopy = false) {
    if (!owner || localFiles || !id || busy || recovery || composing) return
    const active = id === draft?.id
    const note = notes.find(n => n.id === id)
    if (!note) return
    const version = active ? meta?.updatedAt : note.updatedAt
    const name = active ? draft.title : note.title
    setSaving(true)
    try {
      if (!undoCopy && !await askDelete(name, unsaved.has(id))) return
      setDeleting(true)
      const original = await api<Note>('/api/v1/notes/' + id + '?raw=1')
      if (original.body === undefined) throw new Error('无法读取正文，请重试')
      const snapshot = active ? {
        ...original, title: draft.title, body: draft.body, notebook: draft.path, tags: draft.tags, pinned: draft.pinned,
      } : original
      const nextBin = [snapshot, ...bin.filter(n => n.id !== id)]
      storeBin(nextBin)
      try {
        await api(`/api/v1/admin/notes/${id}`, {
          method: 'DELETE', headers: { 'If-Match': JSON.stringify(version) },
        })
      } catch (err) {
        storeBin(bin)
        throw err
      }
      setHistory(previous => previous.filter(step => step.kind !== 'copy' || step.id !== id))
      if (pending.has(id)) {
        const next = new Map(pending)
        next.delete(id)
        setPending(next)
        try { backup().removeItem(storageKey('tab:') + id) } catch {}
      }
      if (active) {
        clearBackup()
        if (place) {
          setDraft(null)
          setMeta(null)
          setConflict(false)
          setError('')
        } else newDocument(blankDocument(), false)
      }
      setTrail(prev => prev.filter(n => n !== id))
      setFuture(prev => prev.filter(n => n !== id))
      if (list.data) list.setData({ notes: notes.filter(n => n.id !== id), total: list.data.total - 1 })
      toast('已移入本机回收站')
      list.reload()
    } catch (err) {
      setPanel(null)
      if (active && err instanceof ApiError && [404, 412].includes(err.status)) setConflict(true)
      setError(err instanceof Error ? err.message : '删除失败')
      list.reload()
    } finally {
      setDeleting(false)
      setSaving(false)
    }
  }

  async function openShare(id = draft?.id) {
    if (!canShare || busy || composing || recovery || conflict) return
    setPanel(null)
    if (id && notes.some(n => n.id === id)) {
      setSharing(notes.find(n => n.id === id))
    } else if (draft && !draft.id) {
      if (draft.visibility === 'public' && !await ask('保存公开笔记？', '保存后，这篇笔记将对所有人公开。', '保存并继续')) return
      const saved = await save()
      if (saved) setSharing({ id: saved, title: draft.title.trim(), visibility: draft.visibility })
    }
  }

  function addTag(raw: string) {
    const tag = raw.trim().replace(/^#+/, '').trim()
    if (!tag || !draft) return
    if (tag.startsWith(prefix)) {
      toast('请在移动菜单中设置笔记本')
      return
    }
    const limit = session?.notebooks ? 12 : 11
    if (draft.tags.length >= limit) {
      toast('最多 ' + limit + ' 个标签')
      return
    }
    if (draft.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      setTagInput('')
      return
    }
    edit({ tags: [...draft.tags, tag] })
    setTagInput('')
  }

  function onTagKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault()
      addTag(tagInput)
    } else if (event.key === 'Backspace' && !tagInput && draft && draft.tags.length > 0) {
      edit({ tags: draft.tags.slice(0, -1) })
    }
  }

  useEffect(() => {
    const selectBody = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a') return
      if (document.querySelector('.dialog,.search-layer')) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select'))) return

      const reader = document.querySelector('article .reader')
      if (reader) {
        event.preventDefault()
        window.getSelection()?.selectAllChildren(reader)
      } else if (textareaRef.current) {
        event.preventDefault()
        textareaRef.current.selectAll()
      }
    }
    window.addEventListener('keydown', selectBody)
    return () => window.removeEventListener('keydown', selectBody)
  }, [])

  const { setBody, wrap, prefixLine, format } = editorCommands(textareaRef, draft)
  function insertBlock(text: string, offset = text.length, length = 0) {
    const element = textareaRef.current
    if (!element || !draft) return
    const start = element.selectionStart
    const end = element.selectionEnd
    const before = draft.body.slice(0, start)
    const after = draft.body.slice(end)
    const lead = before && !before.endsWith('\n') ? '\n' : ''
    const trail = after && !after.startsWith('\n') ? '\n' : ''
    const next = before + lead + text + trail + after
    const cursor = start + lead.length + offset
    setBody(next, cursor, cursor + length)
  }

  const [language, setLanguage] = useState('')
  function insertFence(code: boolean) {
    const element = textareaRef.current
    if (!element || !draft) return
    const selected = draft.body.slice(element.selectionStart, element.selectionEnd)
    const block = fencedBlock(selected, code, code ? language.trim() : '')
    setPanel(null)
    insertBlock(block.text, block.offset, block.length)
  }

  function insertLink(wiki = false) {
    const editor = textareaRef.current
    if (!editor || !draft) return
    const { start, end } = wordRange(draft.body, editor.selectionStart, editor.selectionEnd)
    setLinkSelection({ from: start, to: end, wiki })
    setFloating(null)
    setPanel('link')
  }

  async function uploadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    await uploadFile(file)
  }
  async function uploadFile(file?: File, pasted = false) {
    if (!file || !draft || uploading) return
    setUploading(true)
    setError('')
    try {
      const result = { url: await storeImage(file) }
      const alt = pasted ? '' : file.name.replace(/\.[^.]+$/, '') || '图片'
      // Remove inert before insertBlock restores the editor focus.
      flushSync(() => setUploading(false))
      insertBlock(`![${alt}](${result.url})`)
      toast(localFiles ? '图片已保存到 assets' : '图片已上传')
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片上传失败')
      setUploading(false)
    }
  }

  const titles = useMemo(
    () => new Map(notes.map((note) => [note.title.trim().toLowerCase(), { id: note.id, title: note.title }])),
    [notes],
  )
  useEffect(() => {
    function close(e: Event) {
      if (!(e.target instanceof Element)) return
      if (!e.target.closest('.float-tools')) setFloating(null)
      if (e.target.closest('.menu,.dialog,.curtain,.context-menu')) return
      const trigger = e.target.closest<HTMLElement>('[data-opener]')?.dataset.opener
      setPanel((p) =>
        p === trigger
          ? p
          : p === 'meta' || p === 'insert' || p === 'appearance' || p === 'account'
            ? null
            : p,
      )
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [])
  function position(line: number, column: number) {
    setCaret((prev) => (prev.line === line && prev.column === column ? prev : { line, column }))
    setActiveLine(headingAt(outline.length, i => outline[i].line <= line))
  }
  const contextPath = place ? (place.kind === 'volume' ? place.value || inbox : inbox) : draft?.path || inbox
  const busy = copying || transferring || loadingNote || saving || uploading || deleting
  const detail = useFetch<Note>(draft?.id ? '/api/v1/notes/' + draft.id : null)
  const pageName = place ? place.value || sections.find((s) => s.kind === place.kind)?.label : draft?.title
  useEffect(() => {
    document.title = (localFiles ? '本地文件 · ' : '') + (hasChanges ? '● ' : '') + (pageName || '未命名') + ' · ' + brand
  }, [pageName, hasChanges])
  useEffect(() => {
    const wide = matchMedia('(min-width:920px)')
    const reset = () => setPanel((p) => (p === 'list' ? null : p))
    wide.addEventListener('change', reset)
    return () => wide.removeEventListener('change', reset)
  }, [])
  useEffect(() => {
    const listener = (event: Event) => {
      const { from, value } = (event as CustomEvent).detail
      if ((event as CustomEvent).detail.table) {
        openTable(from)
        return
      }
      setBlock({ from, value, text: value })
      setPanel('block')
    }
    window.addEventListener('notes:edit-block', listener)
    return () => window.removeEventListener('notes:edit-block', listener)
  }, [draft])
  useEffect(() => {
    const container = sheet.current
    if (!container || !outline.length || !toc) return
    let frame = 0
    let headings: { el: Element; index: number }[] | undefined
    const resetHeadings = () => { headings = undefined }
    const scroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (container.scrollTop < 5) {
          setActiveLine(0)
          return
        }
        if (owner && !reading) {
          const line = textareaRef.current?.visibleLine() || 1
          setActiveLine(headingAt(outline.length, i => outline[i].line <= line))
        } else {
          if (!headings || (headings.length && !headings[0].el.isConnected)) {
            headings = [...container.querySelectorAll('.reader :is(h1,h2,h3,h4,h5,h6)')]
              .flatMap((el, index) => el.closest('details:not([open])') ? [] : [{ el, index }])
          }
          const list = headings
          const y = container.getBoundingClientRect().top + 64
          const active = headingAt(list.length, i => list[i].el.getBoundingClientRect().top <= y)
          setActiveLine(list[active]?.index ?? 0)
        }
      })
    }
    container.addEventListener('scroll', scroll, { passive: true })
    container.addEventListener('toggle', resetHeadings, true)
    return () => {
      cancelAnimationFrame(frame)
      container.removeEventListener('scroll', scroll)
      container.removeEventListener('toggle', resetHeadings, true)
    }
  }, [generation, outline, owner, toc, !!draft, reading])
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (document.querySelector('.search-panel')) return
        if (panel || login) {
          setPanel(null)
          setLogin(false)
        } else if (floating) setFloating(null)
        else setZen(false)
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [panel, login, floating, toc])
  function go(p: Place) {
    setPanel(null)
    setZen(false)
    setFloating(null)
    navigate('/' + p.kind + (p.value ? '?path=' + encodeURIComponent(p.value) : ''))
  }
  const visit = useCallback((id: number) => { void openNoteRef.current(id) }, [])
  const props = { notes, paths, current: draft?.id, go, open: visit, create: owner ? startNew : undefined }
  const canEditTree = owner && !localFiles
  const jump = useCallback((line: number, i: number) => {
    setActiveLine(i)
    if (innerWidth < 920) setPanel(null)
    if (owner && !reading) textareaRef.current?.jump(line)
    else {
      const target = sheet.current?.querySelectorAll('.reader .notes-markdown :is(h1,h2,h3,h4,h5,h6)')[i]
      if (target) revealSection(target)
    }
  }, [owner, reading])
  useEffect(() => {
    const container = sheet.current
    if (!container) return
    let top: number | undefined
    let frame = 0
    const remember = () => {
      if (top === undefined) top = container.scrollTop
      container.classList.remove('link-modifier')
    }
    const restore = () => {
      if (top === undefined || document.hidden) return
      const position = top
      top = undefined
      frame = requestAnimationFrame(() => {
        if (container.scrollTop === 0 && position > 0) container.scrollTop = position
      })
    }
    const visibility = () => document.hidden ? remember() : restore()
    const modifier = (event: KeyboardEvent) => {
      container.classList.toggle('link-modifier', event.ctrlKey || event.metaKey)
    }
    const events = new AbortController()
    const options = { signal: events.signal }
    window.addEventListener('blur', remember, options)
    window.addEventListener('focus', restore, options)
    document.addEventListener('visibilitychange', visibility, options)
    window.addEventListener('keydown', modifier, options)
    window.addEventListener('keyup', modifier, options)
    return () => {
      events.abort()
      cancelAnimationFrame(frame)
    }
  }, [generation, !!draft])

  const jumpTop = useCallback(() => {
    sheet.current?.scrollTo(0, 0)
    setPanel(null)
    setActiveLine(0)
  }, [])
  function forgetEmpty(path: string) {
    if (typeof path !== 'string' || path === inbox || notes.some((n) => within(volume(n), path))) return
    const next = extras.filter((p) => !within(p, path))
    remember({kind:'books', paths:extras})
    setBooks(next)
    if (place?.kind === 'volume' && place.value && within(place.value, path)) go({ kind: 'all' })
    toast('已移除空笔记本')
  }
  function setBooks(next: string[]) {
    setExtras(next)
    try {
      localStorage.setItem(storageKey('books'), JSON.stringify(next))
    } catch {}
  }
  function fileAt(path: string, moveDraft = false) {
    const max = session?.notebooks ? 120 : 22
    const clean = validPath(path, max)
    if (!clean) {
      toast('名称无效，最多 5 层、共 ' + max + ' 字，用 / 分隔')
      return
    }
    if (!moveDraft && !paths.includes(clean)) remember({kind:'books', paths:extras})
    setBooks(Array.from(new Set([...extras, clean])))
    if (moveDraft) {
      if (draft) organize({ path: clean })
      else toast('当前没有打开的笔记')
    } else go({ kind: 'volume', value: clean })
    setPanel(null)
  }
  function organize(patch: Partial<Draft>) {
    if (!draft || busy) return
    edit(patch)
    if (!dirty && draft.id && online) void save({ ...draft, ...patch })
  }
  function move() {
    if (!draft) return
    setPanel(null)
    treeRef.current?.moveDraft(draft.path)
  }
  async function changeTree(change: TreeChange, undo = false): Promise<boolean> {
    if (!owner || localFiles || saving || uploading || loadingNote || deleting) return false
    let clean = !dirty
    // Flush a pending private draft first so the tree change doesn't race its autosave.
    if (dirty && draft?.id && draft.visibility === 'private' && privateBase && online && !conflict && !recovery && !composing) {
      if (!(await save())) return false
      clean = true
    }
    const folder = typeof change.key === 'string' ? change.key : ''
    const path = change.kind === 'move' ? change.path : ''
    if (folder && path && !undo && paths.includes(path)) {
      toast('目标位置已有同名笔记本')
      return false
    }
    const targets = notes.filter(n => folder ? within(volume(n), folder) : n.id === change.key)
    if (!targets.length && folder && path && extras.some(p => within(p,folder))) {
      if (!undo) remember({ kind: 'move', key: path, path: folder })
      setBooks(extras.map(p => rebase(p,folder,path)))
      return true
    }
    if (!targets.length) {
      toast(folder ? '笔记本为空' : '笔记已不存在')
      return false
    }
    if (change.kind === 'move') {
      const next = (n: Note) => folder ? rebase(volume(n), folder, path) : path
      if (targets.every(n => next(n) === volume(n))) {
        toast('已在该位置')
        return false
      }
    }
    const revision = edits.current
    setSaving(true)
    try {
      const saved = await saveTreeChange(change, targets, session ?? { signedIn: true, owner: true })
      const before = targets[0]
      if (!undo) {
        if (change.kind === 'rename') remember({ ...change, title: before.title })
        if (change.kind === 'star') remember(change)
        if (change.kind === 'move') remember({ kind: 'move', key: folder ? path : before.id, path: folder || volume(before) })
        if (change.kind === 'duplicate') remember({ kind: 'copy', id: saved[0].id, version: saved[0].updatedAt })
      }
      if (folder && path) setBooks(extras.map(p => rebase(p,folder,path)))
      const map = new Map(saved.map(n => [n.id, n]))
      if (list.data) {
        list.setData({
          notes: change.kind === 'duplicate' ? [...saved, ...notes] : notes.map(n => map.get(n.id) ?? n),
          total: list.data.total + (change.kind === 'duplicate' ? saved.length : 0),
        })
      }
      const updated = draft?.id ? map.get(draft.id) : undefined
      if (updated) {
        const stable = revision === edits.current
        setDraft(current => {
          if (!current || current.id !== updated.id) return current
          const patch: Partial<Draft> = {
            path: volume(updated), tags: labels(updated.tags), pinned: updated.pinned, visibility: updated.visibility,
          }
          if (change.kind === 'rename' && stable) patch.title = updated.title
          return { ...current, ...patch }
        })
        setMeta({ createdAt: updated.createdAt, updatedAt: updated.updatedAt })
      } else if (draft && !draft.id && folder && path) {
        const moved = rebase(draft.path, folder, path)
        if (moved !== draft.path) setDraft({ ...draft, path: moved })
      }
      if (place?.kind === 'volume' && place.value && folder && path && clean) {
        const moved = rebase(place.value, folder, path)
        if (moved !== place.value) navigate('/volume?path=' + encodeURIComponent(moved), { replace: true })
      }
      toast(
        change.kind === 'move'
          ? folder ? '已移动笔记本' : '已移动笔记'
          : change.kind === 'rename'
            ? '已重命名'
            : change.kind === 'star'
              ? saved[0].pinned ? '已收藏' : '已取消收藏'
              : '已另存私密副本',
      )
      list.reload()
      return true
    } catch (err) {
      const active = targets.some(n => n.id === draft?.id)
      if (active && err instanceof ApiError && err.status === 412) setConflict(true)
      setError(
        active && err instanceof ApiError && err.status === 412
          ? folder ? '有笔记已在其他设备更新，请重试移动' : '笔记已更新，请重新操作'
          : err instanceof Error ? err.message : '操作失败',
      )
      list.reload()
      return false
    } finally {
      setSaving(false)
    }
  }
  async function logout() {
    if (dirty ? !(await confirmLeave()) : !(await ask('退出当前账号？', '退出后需要重新登录才能访问在线笔记。', '退出'))) return
    try {
      await api('/api/v1/auth/logout', { method: 'POST' })
      try {
        for (const k of Object.keys(sessionStorage))
          if (k.startsWith('shanhe:tab:')) sessionStorage.removeItem(k)
      } catch {}
      leaving.current = true
      window.location.replace('/')
    } catch {
      toast('退出失败，请稍后重试')
    }
  }
  const [anchor, setAnchor] = useState<Corner | null>(null)
  const [table, setTable] = useState({ rows: 2, cols: 2, from: 0, source: '', cells: [] as string[][] })
  function openTable(at?: number) {
    setAnchor(null)
    const pos = at ?? textareaRef.current?.selectionStart ?? 0
    const body = draft?.body || ''
    let from = body.lastIndexOf('\n', pos - 1) + 1
    const line = (at: number) => body.slice(at, body.indexOf('\n', at) < 0 ? body.length : body.indexOf('\n', at))
    const isRow = (text: string) => /^\s*\|.*\|\s*$/.test(text)
    while (from > 1 && isRow(line(body.lastIndexOf('\n', from - 2) + 1)))
      from = body.lastIndexOf('\n', from - 2) + 1
    const cells: string[][] = []
    let end = from
    while (end < body.length && isRow(line(end))) {
      const row = line(end).trim().slice(1, -1)
      cells.push(row.split(/(?<!\\)\|/).map((v) => v.trim()))
      end += line(end).length + 1
    }
    const sourceFound = pos < end && cells[1]?.every((v) => /^:?-+:?$/.test(v)) && cells.every(r => r.length === cells[0].length)
    if (sourceFound) {
      setTable({ from, source: body.slice(from, end - 1), cells, rows: cells.length - 1, cols: cells[0].length })
    } else setTable({ from: pos, source: '', cells: [], rows: 2, cols: 2 })
    if (at !== undefined && !sourceFound) {
      toast('此表格请在源码模式下调整')
      return
    }
    setPanel('table')
  }
  const tools: [Glyph, string, () => void][] = [
    ['task', '任务列表', () => prefixLine('- [ ] ')],
    ['math', '插入公式', () => insertFence(false)],
    ['disclosure', '插入折叠块', () => {
      const content = textareaRef.current?.selectedText || '内容'
      insertBlock('<details>\n<summary>标题</summary>\n\n' + content + '\n\n</details>')
    }],
    ['image', '插入图片', () => fileRef.current?.click()],
    ['table', '插入或调整表格', openTable],
    ['link', '链接', insertLink],
    ['page', '双向链接', () => insertLink(true)],
    ['code', '代码块', () => setPanel('code')],
    ['format', '引用', () => prefixLine('> ')],
    ['outline', '有序列表', () => prefixLine('1. ')],
    ['outline', '无序列表', () => prefixLine('- ')],
  ]
  const showContents = toc && !place && !!draft
  const localRoot = directory ? directory.folder.split(/[\\/]/).filter(Boolean).pop() || directory.folder : ''
  const crumb = localFiles
    ? place
      ? place.value || pageName || '全部笔记'
      : draft
        ? [localRoot, ...(draft.path ? draft.path.split('/') : [])].filter(Boolean).join('/')
        : localRoot
    : directory && !draft && !place ? directory.folder : place ? place.value || pageName || '全部笔记' : contextPath
  const linkRef = useRef(insertLink)
  linkRef.current = insertLink
  const createRef = useRef(() => startNew(contextPath))
  createRef.current = () => startNew(contextPath)
  useEffect(() => {
    const create = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('.dialog,.search-panel')) return
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'F8' && !place && draft) {
        e.preventDefault()
        setStudy(false)
        setZen((z) => !z)
        setPanel(null)
        return
      }
      if (mod && e.code === 'KeyO' && (owner || e.shiftKey)) {
        e.preventDefault()
        if (e.shiftKey && !place && draft) toggleOutline()
        else if (owner && !reading) pickFiles()
        return
      }
      if (mod && e.code === 'KeyP' && draft && !place) {
        e.preventDefault()
        printRef.current()
        return
      }
      if (owner && !place && !reading && mod && e.shiftKey && e.code === 'KeyK') {
        e.preventDefault()
        linkRef.current(true)
        return
      }
      if (e.ctrlKey && !e.shiftKey && !e.metaKey && e.code === 'KeyN') {
        e.preventDefault()
        if (!e.repeat) createRef.current()
      }
    }
    window.addEventListener('keydown', create)
    return () => window.removeEventListener('keydown', create)
  }, [owner, !!place, !!draft, panel, folded, toc, reading])
  const previous = trail.at(-1)
  const next = future.at(-1)
  const state = !online
    ? '离线'
    : copying || uploading
      ? '上传中'
      : saving
        ? '保存中'
        : dirty
          ? draft?.visibility === 'private' && privateBase
            ? device
              ? '未保存'
              : '待同步'
            : '未保存'
          : draft?.id
            ? device
              ? cloud
                ? syncLabel
                : localFiles ? '已保存到原文件' : '已存本机'
              : '已保存'
            : '新笔记'
  const syncIssue = cloud && /失效|缺失|重试|待同步/.test(syncLabel)
  const saveControl = (
    <button
      aria-label="保存笔记"
      title={phone ? state : '保存 Ctrl + S'}
      aria-description={phone ? state : undefined}
      disabled={busy || conflict}
      className={phone ? 'mini phone-save' : dirty ? 'unsaved' : ''}
      data-attention={phone && (dirty || !online || syncIssue) || undefined}
      onClick={() => void save()}
    >
      <Ink
        name={phone && syncIssue ? 'alert' : !online ? 'offline' : saving ? 'loader' : dirty ? 'save' : 'synced'}
        className={saving ? 'spin' : dirty ? '' : 'saved-icon'}
        size={phone ? 18 : 15}
      />
      {!phone && state}
    </button>
  )
  const navigationTools = (
    <>
      <IconButton
        name="split"
        label="对照阅读"
        active={study}
        action={() => {
          setStudy(!study)
        }}
      />
      <IconButton
        name="outline"
        label="大纲与反向链接"
        active={showContents && !folded && innerWidth >= 920}
        action={toggleOutline}
      />
    </>
  )
  const appearanceTool = (
    <IconButton
      name="type"
      label="阅读与排版"
      active={panel === 'appearance'}
      action={() => setPanel((p) => (p === 'appearance' ? null : 'appearance'))}
    />
  )
  const action = (name: Glyph, label: string, fn: () => void, shortcut?: string) => (
    <button
      key={label}
      data-kind={name}
      className="action"
      onClick={() => {
        setPanel(null)
        fn()
      }}
    >
      <Ink name={name} size={16} />
      {label}
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
  return (
    <div
      data-phone={phone || undefined}
      data-density={appearance.prefs.density ? 'roomy' : 'compact'}
      style={{ ...appearance.style, ...(railWidth ? { '--library-width': railWidth + 'px' } : {}) }}
      onDragOver={(e) => {
        if (owner && !reading && e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        if (!owner || reading || !e.dataTransfer.files.length) return
        e.preventDefault()
        const files = Array.from(e.dataTransfer.files)
        if (files.length === 1 && isImage(files[0]) && draft && !place)
          void uploadFile(files[0])
        else void importNote(files)
      }}
      className={
        'desk' +
        (folded ? ' folded' : '') +
        (zen ? ' zen' : '') +
        (panel === 'list' ? ' mobile-tree' : '') +
        (showContents ? ' show-outline' : '')
      }
    >
      {(panel === 'link' ||
        panel === 'block' ||
        panel === 'list' ||
        (phone && panel === 'account') ||
        login) && (
        <button
          className={'curtain ' + (panel === 'list' || panel === 'account' || login ? 'dim' : '')}
          aria-label="关闭浮层"
          onClick={() => {
            setPanel(null)
            setLogin(false)
          }}
        />
      )}
      <ContextMenu
        writer={textareaRef}
        insert={tools.filter(([icon]) => ['table', 'image', 'math', 'code', 'link', 'task'].includes(icon))}
        create={owner ? (path) => void startNew(path || contextPath) : undefined}
        search={openSearch}
        theme={toggleTheme}
        notify={toast}
        dismissTools={() => setFloating(null)}
        treeMenu={(target) => treeRef.current?.menuFor(target)}
      />
      <aside className="rail" aria-label="笔记库">
        <div className="identity">
          <button
            aria-label={owner ? brand + ' Pro' : brand}
            title={canUseWorkbench ? '工作台' : '全部笔记'}
            onClick={() => go(canUseWorkbench ? { kind: 'workbench' } : { kind: 'all' })}
          >
            <img alt="" src="/brand-mark.svg" />
            <span className="notes-wordmark" aria-hidden="true" />
            {owner && (
              <span className="pro-badge" aria-hidden="true">PRO</span>
            )}
          </button>
          <div className="identity-tools">
            {canUseWorkbench && showContents && <IconButton name="workbench" label="工作台" action={() => go({ kind: 'workbench' })} />}
            <IconButton
              name="find"
              label="搜索笔记"
              action={() => {
                setPanel(null)
                openSearch()
              }}
            />
            {owner ? (
              localFiles ? (
                <IconButton name="folder" label="打开文件夹" disabled={busy || !!recovery}
                  action={() => void browseFolder('pick')} />
              ) : <IconButton name="new" label="新建笔记" action={() => void startNew(contextPath)} />
            ) : (
              <button
                className="signin"
                onClick={() => {
                  setPanel(null)
                  setLogin(true)
                }}
              >
                登录
              </button>
            )}
          </div>
        </div>
        <SidebarPanels showContents={showContents} changeTab={changeTab} disabled={!!place || !draft}
          files={<>
            <div className="rail-scroll" key={directory?.folder}>
              <nav>
                {sections.filter(s => !['recent', 'all'].includes(s.kind) && (canUseWorkbench || !['workbench', 'trash'].includes(s.kind))).map((s) => (
                  <button
                    key={s.kind}
                    className={place?.kind === s.kind ? 'here' : ''}
                    onClick={() => go({ kind: s.kind })}
                  >
                    <Ink name={s.icon} />
                    {s.label}
                    {s.kind === 'trash' && !!bin.length && <small>{bin.length}</small>}
                  </button>
                ))}
              </nav>
              {list.error ? (
                <button onClick={list.reload}>加载失败 · 重试</button>
              ) : localFiles ? (
                directory && (
                  <LocalTree key={directory.folder}
                    notes={notes}
                    paths={paths}
                    current={place ? null : draft?.id}
                    unsaved={unsaved}
                    folder={directory.folder}
                    hasParent={directory.hasParent}
                    fileAction={command => void browseFolder(command)}
                    canRestore={!!directory.recoverable}
                    canUndo={!!draft?.id && !!meta && !dirty}
                    busy={busy || saving || uploading || loadingNote || deleting || !!recovery}
                    open={visit}
                    parent={() => void browseFolder('parent')}
                    refresh={() => (hasChanges ? toast('请先保存修改') : location.reload())}
                  />
                )
              ) : (
                <>
                {inverse && <div className="file-actions">
                  <button title="文件树中可按 Ctrl+Z" disabled={busy || saving} onClick={() => void undoFile()}>撤销操作</button>
                </div>}
                <Tree
                  ref={treeRef}
                  notes={notes}
                  paths={paths}
                  current={draft?.id}
                  unsaved={unsaved}
                  place={place}
                  go={go}
                  open={visit}
                  create={canEditTree ? startNew : undefined}
                  max={session?.notebooks ? 120 : 22}
                  busy={busy || saving || uploading || loadingNote || deleting}
                  recordLayout={apply => remember({kind:'layout',apply})}
                  undoFile={() => void undoFile()}
                  change={changeTree}
                  remove={(key) => (typeof key === 'string' ? forgetEmpty(key) : void remove(key))}
                  fileAt={fileAt}
                  importFiles={(files, path) => void importNote(files, path)}
                  notify={toast}
                  search={openSearch}
                  share={canShare ? id => void openShare(id) : undefined}
                />
                </>
              )}
            </div>

            {owner && !localFiles && (
              <div className="rail-create">
                <button
                  aria-label="导入本地文件"
                  onClick={() => {
                    setPanel(null)
                    pickFiles()
                  }}
                >
                  <Ink name="import" size={16} />
                  导入文档
                </button>
                <button
                  title="导出已保存的全部笔记和图片"
                  onClick={() => {
                    setPanel(null)
                    void transfer(() => exportLibrary(notes))
                  }}
                >
                  <Ink name="archive" size={16} />
                  导出笔记库
                </button>
              </div>
            )}
          </>}
          contents={<>
            {draft && (
              <Outline
                key={generation}
                title={draft.title}
                items={outline}
                active={activeLine}
                backlinks={detail.data?.backlinks || noBacklinks}
                open={visit}
                jump={jump}
                top={jumpTop}
              />
            )}
          </>}
        />
        <div className="rail-foot">
          <button disabled={localFiles} data-opener="account" onClick={() => setPanel((p) => (p === 'account' ? null : 'account'))}>
            <span className={owner && session?.profile?.avatar ? 'monogram has-avatar' : 'monogram'}>
              {owner && session?.profile?.avatar ? (
                <img alt="" src={safeAvatar(session.profile.avatar)} />
              ) : (
                <Ink name={device ? 'computer' : 'person'} size={15} />
              )}
            </span>
            {owner ? session?.profile?.displayName || '在线笔记库' : '访客阅读'}
            <Ink name="right" size={12} />
          </button>
          <IconButton name={theme === 'day' ? 'moon' : 'sun'} label="切换明暗" action={toggleTheme} />
          <EcosystemSwitcher />
        </div>
      </aside>
      <div
        className="rail-handle"
        role="separator"
        tabIndex={0}
        aria-label="侧栏宽度"
        aria-orientation="vertical"
        aria-valuemin={215}
        aria-valuemax={460}
        aria-valuenow={railWidth || Math.round(Math.min(296, Math.max(236, innerWidth * 0.19)))}
        onDoubleClick={() => resizeRail(0)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            resizeRail(e.currentTarget.offsetLeft + (e.key === 'ArrowRight' ? 12 : -12))
          } else if (e.key === 'Home') resizeRail(0)
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          e.preventDefault()
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeRail(e.clientX)
        }}
      />
      <main className="leaflet">
        {((loadingNote && (draft || place)) || (list.loading && place) || uploading) && (
          <div className="note-progress">
            <Loading>{uploading ? '正在上传' : '正在读取笔记'}</Loading>
          </div>
        )}
        <PageBar>
          <IconButton
            name="panel"
            label="切换笔记库"
            action={() => {
              if (innerWidth < 920) setPanel('list')
              else setFolded(!folded)
            }}
          />
          <div className="history">
            <IconButton
              name="left"
              label="返回上一篇"
              disabled={!previous && !place}
              action={() =>
                place
                  ? navigate(draft?.id ? '/notes/' + draft.id : '/')
                  : previous && void openNote(previous, 'back')
              }
            />
            <IconButton
              name="right"
              label="前往下一篇"
              disabled={!next}
              action={() => next && void openNote(next, 'forward')}
            />
          </div>
          <div className="crumb">
            <Ink name={place?.kind === 'workbench' ? 'workbench' : 'folder'} size={15} />
            {crumb.split('/').map((v, i, a) => (
              <span key={i}>
                {i > 0 && <Ink name="right" size={11} />}
                <button
                  onClick={() => {
                    if (localFiles) {
                      if (!place && draft) {
                        if (i === 0) go({ kind: 'all' })
                        else go({ kind: 'volume', value: a.slice(1, i + 1).join('/') })
                      } else if (place && !place.value) go(place)
                      else go({ kind: 'volume', value: a.slice(0, i + 1).join('/') })
                      return
                    }
                    if (place && !place.value) go(place)
                    else
                      go({
                        kind: place?.kind === 'tags' ? 'tags' : 'volume',
                        value: a.slice(0, i + 1).join('/'),
                      })
                  }}
                >
                  {v}
                </button>
              </span>
            ))}
            {!place && draft && (
              <span className="file-crumb">
                <Ink name="right" size={11} />
                {owner && !reading ? (
                  <input
                    ref={titleRef}
                    readOnly={localFiles}
                    className="file-name"
                    aria-label="文件名"
                    maxLength={120}
                    placeholder="未命名笔记"
                    value={draft.title}
                    onCompositionStart={() => setComposing(true)}
                    onCompositionEnd={() => setComposing(false)}
                    onChange={(e) => edit({ title: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) textareaRef.current?.jump(1)
                    }}
                  />
                ) : (
                  <span>{draft.title || '未命名笔记'}</span>
                )}
                <span className="file-extension">.md</span>
              </span>
            )}
          </div>
          {device && !cloud && !phone && <>
            {draft && !place && <IconButton name="export" label="上传到知识库" disabled={busy || !!recovery}
              action={() => void uploadCurrent()} />}
            <IconButton name="library" label="打开知识库" action={openLibrary} />
          </>}
          {owner && !localFiles && place?.kind !== 'workbench' && !(phone && !place && draft) && (
            <button className="phone-new mini" aria-label="快速新建" onClick={() => startNew(contextPath)}>
              <Ink name="new" />
            </button>
          )}
          {!place && draft && (
            <>
              {owner && !localFiles && !reading && (
                <IconButton
                  name="star"
                  label={draft.pinned ? '取消收藏' : '收藏笔记'}
                  disabled={busy}
                  action={() => organize({ pinned: !draft.pinned })}
                  active={draft.pinned}
                />
              )}
              {phone ? (
                owner && (
                  <>
                    {!reading && saveControl}
                    <button
                      className="phone-mode"
                      aria-label={reading ? '退出阅读模式' : '阅读模式'}
                      onClick={() => setReadingMode(!reading)}
                    >
                      {reading ? '编辑' : '阅读'}
                    </button>
                  </>
                )
              ) : (
                <>
                  {navigationTools}
                  {appearanceTool}
                  {canShare && <IconButton name="share" label="分享笔记" disabled={busy || conflict || !!recovery}
                    active={notes.find(n => n.id === draft.id)?.shared ?? false} action={() => void openShare()} />}
                </>
              )}
              <IconButton
                name="more"
                label="更多操作"
                action={() => setPanel((p) => (p === 'meta' ? null : 'meta'))}
              />
            </>
          )}
        </PageBar>
        {transferring && (
          <div role="status" className="toast">
            正在整理文档与图片…
          </div>
        )}
        {!!importStatus && (
          <div role="status" className="warning">
            {importStatus}
            <button onClick={() => setImportStatus('')}>关闭</button>
          </div>
        )}
        {(error || recovery || conflict) && (
          <div className="warning" role="alert">
            {conflict && draft ? (
              <>
                <span>此笔记在其他设备上有变动。</span>
                <button onClick={() => copyDraft(draft)}>另存私密副本</button>
                {draft.id && <button onClick={() => void openNote(draft.id!)}>重新读取</button>}
              </>
            ) : recovery ? (
              <>
                <span>上次还有内容未保存。</span>
                <button onClick={() => copyDraft(recovery)}>恢复为副本</button>
                <button onClick={clearBackup}>放弃</button>
              </>
            ) : (
              <>
                {error}
                <button onClick={() => setError('')}>关闭</button>
              </>
            )}
          </div>
        )}
        {place?.kind === 'trash' ? (
          <div className="index-scroll">
            <section className="index-page recycle-page">
              <div className="index-title"><h1>回收站</h1><small>{bin.length} 篇</small></div>
              <p>已删除的副本保存在本机，恢复后将成为私密笔记。</p>
              {bin.length > 0 ? bin.map(item => (
                <article className="index-row" key={item.id}>
                  <Ink name="page" size={18}/>
                  <span>
                    <strong>{item.title || '未命名'}</strong>
                    <small>{item.summary || volume(item)}</small>
                  </span>
                  <span>{volume(item)}</span>
                  <button disabled={saving || deleting} onClick={() => void restore(item)}>恢复</button>
                  <button disabled={saving || deleting} aria-label="永久删除" title="永久删除" onClick={() => void clearBinItem(item)}><Ink name="trash" size={16}/></button>
                </article>
              )) : <div className="recycle-empty"><Ink name="trash" size={36}/>回收站为空</div>}
            </section>
          </div>
        ) : place?.kind === 'workbench' ? (
          <Workbench {...props} profile={session?.profile} saveButton={captureSave} capture={capture} setCapture={setCapture} search={openSearch} notebooks={session?.notebooks}
            reload={list.reload} busy={busy || list.loading || !list.data} pending={unsaved}
            notify={toast} />
        ) : place && (
          <IndexPage key={loc.pathname + loc.search} {...props} forgetEmpty={forgetEmpty} place={place} />
        )}
        {!draft && !place && (
          <div className="empty-page">
            {list.loading || loadingNote ? (
              <Loading>正在读取笔记</Loading>
            ) : localFiles ? (
              <span>{error || (notes.length ? '请从侧栏选择 Markdown 文件' : '当前目录没有 Markdown 文件')}</span>
            ) : (
              <button onClick={() => go({ kind: 'all' })}>打开笔记库</button>
            )}
          </div>
        )}
        {draft && (
          <div
            className={'reading-room' + (study ? ' compare' : '')}
            ref={room}
            hidden={!!place}
            inert={loadingNote || uploading || deleting || closing || !!closeTarget || !!recovery}
          >
            <article
              key={generation}
              ref={sheet}
              className="manuscript"
              onMouseMove={event => event.currentTarget.classList.toggle('link-modifier', event.ctrlKey || event.metaKey)}
              onClickCapture={(event) => {
                if (!(event.target instanceof Element)) return
                const link = event.target.closest<HTMLElement>('[data-link], a[href]')
                const href = link?.dataset.link ?? link?.getAttribute('href')
                if (!href?.startsWith('#')) return
                event.preventDefault()
                if (!event.ctrlKey && !event.metaKey) return
                let id = href.slice(1)
                try { id = decodeURIComponent(id) } catch { return }
                const index = outline.findIndex(h => h.slug === id || 'notes-heading-' + h.slug === id)
                if (index < 0) return
                jump(outline[index].line, index)
              }}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
            >
              {draft.tags.length > 0 && (
                <div className="byline">
                  {draft.tags.map((t) => (
                    <button key={t} onClick={() => go({ kind: 'tags', value: t })}>
                      <span>#</span>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              <Suspense fallback={<Loading>正在排版</Loading>}>
                {owner && !reading ? (
                  <Writer
                    notify={toast}
                    key={generation}
                    source={source}
                    value={draft.body}
                    handle={textareaRef}
                    format={format}
                    onImage={(file, pasted) => void uploadFile(file, pasted)}
                    onChange={(body) => edit({ body })}
                    onSelection={setFloating}
                    onPosition={position}
                    onWiki={(name) => {
                      const match = titles.get(name.toLowerCase().trim())
                      if (match) visit(match.id)
                      else toast('未找到对应笔记')
                    }}
                  />
                ) : (
                  <div className="reader" key={generation}>
                    <Markdown body={draft.body} />
                  </div>
                )}
              </Suspense>
            </article>
            {study && panes.map(key => <ComparePane key={key} paneId={key}
              reorder={from => setPanes(prev => {
                if (from === key || !prev.includes(from)) return prev
                const next = prev.filter(id => id !== from)
                next.splice(prev.indexOf(key),0,from)
                return next
              })}
              notes={notes} active={draft.id ?? undefined}
              editable={owner} notebooks={session?.notebooks} reload={list.reload}
              render={body => <Suspense fallback={<Loading>正在排版</Loading>}><Markdown body={previewWikiLinks(body,titles)} preview /></Suspense>}
              add={() => { const id = nextPane.current++; setPanes(prev => [...prev,id])
                requestAnimationFrame(() => room.current?.lastElementChild?.scrollIntoView({inline:'nearest',block:'nearest'})) }}
              close={() => panes.length === 1 ? setStudy(false) : setPanes(prev => prev.filter(id => id !== key))}
            />)}

          </div>
        )}
        {!place && draft && (
          <footer className="colophon">
            {owner ? (
              !reading && (
                <>
                  <button
                    className={source ? 'lit' : ''}
                    aria-pressed={source}
                    aria-label="切换源码模式"
                    title="切换源码模式 Ctrl + /"
                    onClick={() => setSource(!source)}
                  >
                    <Ink name={source ? 'pen' : 'code'} size={16} />
                    {!phone && (source ? '即时排版' : '源码')}
                  </button>
                  <IconButton
                    name="format"
                    label="格式与插入"
                    action={() => setPanel((p) => (p === 'insert' ? null : 'insert'))}
                  />
                  <div className="touch-edit" onMouseDown={(e) => e.preventDefault()}>
                    <IconButton name="undo" label="撤销" action={() => textareaRef.current?.command('undo')} />
                    <IconButton name="redo" label="重做" action={() => textareaRef.current?.command('redo')} />
                  </div>
                  {!phone && saveControl}
                </>
              )
            ) : (
              <button
                onClick={() => {
                  setPanel(null)
                  setLogin(true)
                }}
              >
                <Ink name="pen" size={15} />
                登录书写
              </button>
            )}
            {phone && (
              <>
                {navigationTools}
                {(!owner || reading) && appearanceTool}
              </>
            )}
            <span className="spacer" />
            {owner && !reading && (
              <span className="caret-position">
                行 {caret.line}，列 {caret.column}
              </span>
            )}
            <span className="count">{chars.toLocaleString()} 字符</span>
            <button
              data-opener="meta"
              className="privacy"
              onClick={() => setPanel((p) => (p === 'meta' ? null : 'meta'))}
            >
              <Ink name={draft.visibility === 'private' ? 'lock' : 'globe'} size={13} />
              {localFiles ? '本地文件' : device && !cloud ? '本机' : draft.visibility === 'private' ? '私密' : '公开'}
            </button>
            {!phone && owner && (
              <button
                className={reading ? 'lit' : ''}
                aria-pressed={reading}
                aria-label={reading ? '退出阅读模式' : '阅读模式'}
                title={reading ? '退出阅读模式' : '阅读模式：只阅读，防止误操作'}
                onClick={() => setReadingMode(!reading)}
              >
                <Ink name={reading ? 'pen' : 'book'} size={14} />
                {reading ? '退出阅读' : '阅读模式'}
              </button>
            )}
            <IconButton
              name="focus"
              label={zen ? '退出专注' : '专注模式'}
              active={zen}
              action={() => {
                if (!zen) setStudy(false)
                setZen(!zen)
                setPanel(null)
              }}
            />
          </footer>
        )}
      </main>
      {!phone && owner && floating && !panel && !place && !reading && (
        <div
          className="float-tools"
          role="group"
          aria-label="选区格式"
          data-tip-below={floating.y < 84}
          style={{
            left: Math.max(6, Math.min(innerWidth - 260, floating.x - 12)),
            top: Math.max(4, floating.y - 45),
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {([
            ['bold', '加粗', () => format('b')],
            ['italic', '斜体', () => format('i')],
            ['underline', '下划线', () => wrap('<u>', '</u>')],
            ['strike', '删除线', () => wrap('~~', '~~')],
            ['highlight', '高亮', () => wrap('==', '==')],
            ['link', '添加链接', insertLink],
            ['code', '行内代码', () => wrap('\x60', '\x60')],
            ['close', '关闭工具栏', () => setFloating(null)],
          ] as const).filter(([icon]) => !floating.multiline || (icon !== 'link' && icon !== 'code')).map(([icon, label, action]) => (
            <button key={icon} type="button" aria-label={label} onClick={() => action()}>
              <Ink name={icon} strokeWidth={icon === 'bold' ? 2.8 : 1.8} />
            </button>
          ))}
        </div>
      )}
      {printing && <Suspense fallback={null}>
        <PrintCopy job={printing} done={failure => {
          setPrinting(undefined)
          if (failure) setError(failure)
        }} />
        <div role="status" className="toast">正在导出 PDF…</div>
      </Suspense>}
      {panel === 'appearance' && (
        <Appearance
          {...appearance}
          theme={theme}
          toggleTheme={toggleTheme}
          focus={() => {
            setStudy(false)
            setPanel(null)
            setZen(true)
          }}
        />
      )}
      {panel === 'code' && draft && (
        <form className="dialog" role="dialog" aria-label="插入代码块" onSubmit={(e) => {
          e.preventDefault()
          insertFence(true)
        }}>
          <h2>插入代码块</h2>
          <LanguageInput value={language} change={setLanguage} />
          <footer>
            <button type="button" onClick={() => setPanel(null)}>取消</button>
            <button type="submit" className="primary">插入</button>
          </footer>
        </form>
      )}
      {panel === 'table' && draft && (
        <form className="dialog" role="dialog" aria-labelledby="table-title" onSubmit={async (e) => {
          e.preventDefault()
          if (anchor) {
            toast('请再选择右下角，或重选起点')
            return
          }
          const { rows, cols, cells, source, from } = table
          if (source && draft.body.slice(from, from + source.length) !== source) {
            toast('正文已变化，请重新打开表格')
            setPanel(null)
            return
          }
          if (cells.some((row, i) => i !== 1 && row.some((v, j) => v && (i > rows || j >= cols))) &&
              !await ask('缩小表格？', '缩小表格将删除末尾行或列中的内容，继续吗？', '继续缩小')) return
          const text = Array.from({ length: rows + 1 }, (_, i) =>
            '| ' + Array.from({ length: cols }, (_, j) => cells[i]?.[j] ??
              (i === 1 ? '---' : i ? '' : ['项目', '内容'][j] || `列 ${j + 1}`)).join(' | ') + ' |'
          ).join('\n')
          setPanel(null)
          if (!source) insertBlock(text, text.indexOf('\n') + 3)
          else {
            const cursor = from + text.indexOf('\n') + 3
            setBody(draft.body.slice(0, from) + text + draft.body.slice(from + source.length), cursor, cursor)
          }
        }}>
          <h2 id="table-title">{table.source ? '调整表格' : '插入表格'}</h2>
          <TableGrid anchor={anchor} setAnchor={setAnchor} rows={table.rows} cols={table.cols} minRows={table.cells.length === 2 ? 1 : 2}
            resize={(rows, cols) => setTable({ ...table, rows, cols })} />
          <details className="table-precise" onToggle={e => { if (e.currentTarget.open) setAnchor(null) }}>
            <summary>手动填写行数和列数</summary>
          <div style={{ display: 'flex', gap: 16 }}>
            {(['rows', 'cols'] as const).map((key) => (
              <label key={key} style={{ flex: 1 }}>{key === 'rows' ? '行数（含表头）' : '列数'}
                <input type="number" required min={key === 'rows' && table.cells.length !== 2 ? 2 : 1}
                  max={key === 'rows' ? Math.max(100, table.cells.length - 1) : Math.max(30, table.cells[0]?.length || 0)}
                  value={table[key] || ''} onFocus={e => e.target.select()}
                  onChange={e => { setAnchor(null); setTable({ ...table, [key]: Number(e.target.value) }) }} />
              </label>
            ))}
          </div>
          </details>
          {table.source && <p>保留左上角内容，从右侧和底部增减行列。</p>}
          <footer>
            <button type="button" onClick={() => setPanel(null)}>取消</button>
            <button type="submit" disabled={!!anchor} className="primary">{table.source ? '应用' : '插入'}</button>
          </footer>
        </form>
      )}
      {panel === 'block' && draft && (
        <form
          className="dialog edit-block"
          role="dialog"
          aria-label="编辑 Markdown"
          onSubmit={(e) => {
            e.preventDefault()
            const { from, value, text } = block
            if (draft.body.slice(from, from + value.length) !== value) {
              toast('正文已变化，请重新打开')
              setPanel(null)
              return
            }
            setPanel(null)
            setBody(
              draft.body.slice(0, from) + text + draft.body.slice(from + value.length),
              from + text.length,
              from + text.length,
            )
          }}
        >
          <h2>
            {detailsStart.test(block.value) ? '折叠块' : block.value.startsWith('$') ? '公式' :
              /^(`{3,}|~{3,})/.test(block.value) ? 'Mermaid' : '图片'}
          </h2>
          <textarea
            autoFocus
            aria-label="Markdown 内容"
            spellCheck={false}
            rows={Math.min(10, Math.max(2, block.text.split('\n').length))}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') e.currentTarget.form?.requestSubmit()
            }}
            value={block.text}
            onChange={(e) => setBlock({ ...block, text: e.target.value })}
          />
          <footer>
            <button type="button" onClick={() => setPanel(null)}>
              取消
            </button>
            <button className="primary" title="Ctrl + Enter">
              应用
            </button>
          </footer>
        </form>
      )}
      {panel === 'link' && draft && (
        <LinkPicker
          notes={notes.filter((n) => n.id !== draft.id)}
          wiki={linkSelection.wiki}
          initial={draft.body.slice(linkSelection.from, linkSelection.to)}
          close={() => setPanel(null)}
          apply={(text) => {
            const { from, to } = linkSelection
            setPanel(null)
            setBody(
              draft.body.slice(0, from) + text + draft.body.slice(to),
              from + text.length,
              from + text.length,
            )
          }}
        />
      )}
      {login && !owner && (
        <div role="dialog" aria-label="登录" className="dialog login-dialog">
          <IconButton name="close" label="访客阅读" action={() => setLogin(false)} />
          <LoginGate local={!!session?.local} standalone={session?.mode === 'standalone'} onSuccess={refreshSession} />
        </div>
      )}
      {sharing && <ShareDialog note={sharing} refresh={list.reload} close={() => setSharing(undefined)} />}
      {panel === 'meta' && draft && (
        <div className="menu properties">
          {device && !cloud && <>
            {action('export', '上传到知识库', () => void uploadCurrent())}
            {action('library', '打开知识库', openLibrary)}
            <hr />
          </>}
          {phone && owner && (
            <>
              <small role="status">{state}</small>
              {action('new', '快速新建', () => void startNew(contextPath))}
              {!reading && action('type', '阅读与排版', () => setPanel('appearance'))}
            </>
          )}
          {meta && <small>更新于 {dateLabel(meta.updatedAt, true)}</small>}
          {owner && !localFiles && !reading && (
            <label className="rename">
              文件名
              <input
                aria-label="重命名笔记"
                maxLength={120}
                defaultValue={draft.title}
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value.trim() !== draft.title)
                    edit({ title: e.target.value.trim() })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
            </label>
          )}
          {owner && !localFiles && !reading && (
            <button
              className="action mobile-star"
              onClick={() => {
                organize({ pinned: !draft.pinned })
                setPanel(null)
              }}
            >
              <Ink name="star" />
              {draft.pinned ? '取消收藏' : '收藏笔记'}
            </button>
          )}
          {owner && !reading && (
            <>
              {action('find', '查找与替换', () => textareaRef.current?.command('search'), 'Ctrl F')}
              <hr />
              {!localFiles && <>
              {action('folder', '移动到…', move)}
              {action('copy', '另存私密副本', () => copyDraft(draft))}
              <hr />
              {action('import', '导入 Markdown / ZIP', pickFiles, 'Ctrl O')}
              </>}
            </>
          )}
          {action('export', '导出 Markdown', () => void transfer(() => exportText(draft.title, draft.body)))}
          {action(
            'archive',
            '导出文档与图片 (.zip)',
            () => void transfer(() => exportZip([draft], draft.title)),
          )}
          {action('print', '导出 PDF', exportPdf, 'Ctrl P')}
          {!packaged && window.showSaveFilePicker && action('print', '打印 / 矢量 PDF', () => exportPdf(true))}
          {canShare && action('share', '分享笔记', () => void openShare())}
          {!device &&
            draft.id &&
            action('link', draft.visibility === 'private' ? '复制自用链接' : '复制笔记链接', async () => {
              try {
                await navigator.clipboard.writeText(location.origin + '/notes/' + draft.id)
                toast('链接已复制')
              } catch {
                toast('无法写入剪贴板')
              }
            })}
          {owner && !localFiles && !reading && (
            <>
              <hr />
              <label htmlFor="note-tags">标签</label>
              <div className="tag-edit">
                {draft.tags.map((t) => (
                  <button key={t} onClick={() => edit({ tags: draft.tags.filter((n) => n !== t) })}>
                    #{t} ×
                  </button>
                ))}
                <input
                  id="note-tags"
                  placeholder="添加标签，回车确认"
                  aria-label="添加标签"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={onTagKey}
                  onBlur={() => addTag(tagInput)}
                />
              </div>
              {!device || cloud ? (
                <>
                  <label>
                    可见范围
                    <select
                      aria-label="可见范围"
                      value={draft.visibility}
                      onChange={(e) => edit({ visibility: e.target.value as Visibility })}
                    >
                      <option value="private">仅自己</option>
                      <option value="public">公开</option>
                    </select>
                  </label>
                  {draft.visibility === 'private' && (
                    <small>私密笔记自动保存，更改可见范围需手动保存。{notes.find(n => n.id === draft.id)?.shared && '此笔记仍有有效的分享链接。'}</small>
                  )}
                </>
              ) : (
                <small>自动保存在此设备，建议定期导出笔记库备份。</small>
              )}
              <hr />
              {action('save', '保存修改', () => void save(), 'Ctrl S')}
              {draft.id && action('trash', '删除笔记', () => void remove())}
            </>
          )}
        </div>
      )}
      {panel === 'account' && (
        <div className="menu account" role={phone ? 'dialog' : undefined} aria-label={phone ? '账户与笔记库' : undefined}>
          {phone && (
            <header>
              账户与笔记库
              <IconButton name="close" label="关闭账户面板" action={() => setPanel(null)} />
            </header>
          )}
          {owner && (cloud || !device) && (
            <div className="pro-card">
              <span className="monogram">
                {session?.profile?.avatar ? (
                  <img alt="" src={safeAvatar(session.profile.avatar)} />
                ) : (
                  <Ink name={device ? 'computer' : 'person'} size={15} />
                )}
              </span>
              <div className="pro-card-text">
                <strong title={session?.profile?.displayName}>{session?.profile?.displayName || '站长笔记库'}</strong>
                {session?.profile?.level && <small>Lv.{session.profile.level}</small>}
              </div>
              <span className="pro-badge">PRO</span>
              <small className="pro-membership">永久有效</small>
              <span className="pro-number">{session?.cardNumber}</span>
            </div>
          )}
          {owner && action('import', '导入 Markdown / ZIP', () => pickFiles())}
          {owner && action('archive', '导出已保存的笔记库', () => void transfer(() => exportLibrary(notes)))}
          {!packaged && (
            <a className="action" href={device ? '/' : '/local'}>
              <Ink name={device ? 'globe' : 'computer'} size={16} />
              {device ? '返回在线笔记库' : '打开本机笔记库'}
            </a>
          )}
          {!packaged && (
            <a className="action" href="/download">
              <Ink name="download" size={16} />
              下载客户端
            </a>
          )}
          {!device &&
            (owner
              ? action('enter', '退出登录', () => void logout())
              : action('enter', '登录书写', () => setLogin(true)))}
          {packaged && (
            <div className="device-login">
              {cloud && (
                <>
                  <button className="action" onClick={() => void sync()}>
                    <Ink name="synced" size={16} /> 立即同步
                    {phone && <span role="status">{syncLabel}</span>}
                  </button>
                  {!phone && <p role="status">{syncLabel}</p>}
                </>
              )}
              {localStorage.getItem('shanhe:session') && (
                <button className="action" onClick={() => void switchLibrary()}>
                  <Ink name={cloud ? 'computer' : 'globe'} size={16} />
                  {cloud ? '切换到本机库' : '返回站长库'}
                </button>
              )}
              {((!cloud && !localStorage.getItem('shanhe:session')) || syncLabel.includes('登录失效')) && (
                <>
                  <a className="action" href={site + '/connect'}>
                    <Ink name="enter" size={16} />
                    {cloud ? '重新授权' : '登录站长账号'}
                  </a>
                  <p>在系统浏览器登录并生成授权码，复制到这里。站长库与本机库分开保存。</p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void changeAccount(false)
                    }}
                  >
                    <input
                      type="password"
                      autoComplete="off"
                      aria-label="一次性授权码"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="粘贴一次性授权码"
                    />
                    <button disabled={connecting || !code.trim()}>连接</button>
                  </form>
                </>
              )}
              {cloud && (
                <>
                  <p>断网时可继续编辑，联网后自动同步。退出后保留离线缓存，重新授权可打开。</p>
                  <button className="action sign-out" disabled={connecting} onClick={() => void changeAccount(true)}>
                    <Ink name="enter" size={16} />
                    退出站长账号
                  </button>
                </>
              )}
              {accountError && <p role="alert">{accountError}</p>}
            </div>
          )}
          {!device && owner && !session?.local && (
            <a className="action" href="/connect">
              <Ink name="computer" size={16} />
              连接客户端
            </a>
          )}
          {device && !cloud && <p className="quiet">本机内容不会自动上传。清除应用数据或卸载前请先导出备份。</p>}
        </div>
      )}
      {panel === 'insert' && (
        <div className="menu insert" onMouseDown={(e) => e.preventDefault()}>
          <div className="inline-tools">
            <button
              onClick={() => {
                format('b')
                setPanel(null)
              }}
            >
              <strong>加粗</strong>
            </button>
            <button
              onClick={() => {
                format('i')
                setPanel(null)
              }}
            >
              <i>斜体</i>
            </button>
            <button
              onClick={() => {
                wrap('\x60', '\x60')
                setPanel(null)
              }}
            >
              行内代码
            </button>
          </div>
          <hr />
          <div className="heading-tools">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <button
                key={n}
                onClick={() => {
                  format(String(n))
                  setPanel(null)
                }}
              >
                H{n}
              </button>
            ))}
          </div>
          {tools.map(([icon, label, fn]) => action(icon, label, fn))}
        </div>
      )}
      <input hidden type="file" ref={fileRef} accept="image/*" onChange={uploadImage} />
      <input
        hidden
        type="file"
        ref={importRef}
        multiple
        accept=".md,.markdown,.txt,.zip,.png,.jpg,.jpeg,.gif,.webp,.svg"
        onChange={(e) => {
          void importNote(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  )
}
