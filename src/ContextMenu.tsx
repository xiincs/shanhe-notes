import { imageMenu } from './imageMenu'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Ink, type Glyph } from './Ink'
import type { WriterHandle } from './Writer'

interface Actions {
  insert: [Glyph, string, () => void][]
  writer: RefObject<WriterHandle | null>
  create?: (path?: string) => void
  search: () => void
  theme: () => void
  notify: (message: string) => void
  dismissTools: () => void
  treeMenu: (target: HTMLElement) => MenuItem[] | undefined
}
export type MenuItem = {
  label: string
  icon: Glyph
  run: () => unknown
  key?: string
  disabled?: boolean
  children?: MenuItem[]
  divider?: boolean
}

function itemsFor(target: HTMLElement, actions: Actions) {
  const items: MenuItem[] = []
  const add = (label: string, icon: Glyph, run: MenuItem['run'], key?: string, disabled = false, divider = false) =>
    items.push({ label, icon, run, key, disabled, divider })
  const row = target.closest<HTMLElement>('.outline-jump,.outline-root,.search-result')
  const link = target.closest<HTMLAnchorElement>('a[href]')
  const field = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null
  const password = field?.type === 'password'
  const editor = target.closest('.cm-content') ? actions.writer.current : null
  const selected = field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
    : editor ? editor.selectedText : window.getSelection()?.toString() || ''
  const copy = (text: string) => navigator.clipboard.writeText(text)

  const block = target.closest<HTMLElement>('[data-object]')
  if (editor && block) {
    if (block.dataset.object === '图片') return imageMenu(block, actions.notify)
    const cell = target.closest<HTMLTableCellElement>('td,th')
    const row = (cell?.parentElement as HTMLTableRowElement | null)?.rowIndex
    const column = cell?.cellIndex
    const run = (action: string) => block.dispatchEvent(new CustomEvent('notes:object', {
      detail: { action, row, column },
    }))
    const name = block.dataset.object
    if (name === '表格' && cell) {
      add(row === 0 ? '在上方插入新表头' : '在上方插入一行', 'table', () => run('above'))
      add('在下方插入一行', 'table', () => run('below'))
      add('在左侧插入一列', 'table', () => run('left'), undefined, false, true)
      add('在右侧插入一列', 'table', () => run('right'))
    } else if (name === '表格') {
      add('在底部加一行', 'table', () => run('row'))
      add('在右侧加一列', 'table', () => run('column'))
    }
    add((name === '表格' ? '调整' : '编辑') + name, 'code', () => run('edit'), undefined, false, !!cell)
    add('删除' + name, 'trash', () => run('delete'), 'Del', false, true)
    return items
  }
  if (field || editor) {
    const start = editor?.selectionStart ?? field?.selectionStart
    const end = editor?.selectionEnd ?? field?.selectionEnd
    const insert = (text: string) => {
      // The OS clipboard permission prompt may outlive the original selection.
      const unchanged = editor
        ? editor === actions.writer.current && editor.selectionStart === start &&
          editor.selectionEnd === end && editor.selectedText === selected
        : field?.isConnected && field.selectionStart === start && field.selectionEnd === end &&
          field.value.slice(start ?? 0, end ?? 0) === selected
      if (!unchanged) {
        actions.notify('选区已变化，请重新操作')
        return
      }
      if (editor) {
        editor.insertText(text)
      } else if (field?.isConnected) {
        field.focus()
        document.execCommand(text ? 'insertText' : 'delete', false, text)
      }
    }
    if (editor) {
      add('撤销', 'undo', () => editor.command('undo'), 'Ctrl Z')
      add('重做', 'redo', () => editor.command('redo'), 'Ctrl Y')
    }
    if (!password) {
      add('剪切', 'cut', async () => { await copy(selected); insert('') }, 'Ctrl X',
        !selected || field?.readOnly, !!editor)
      add('复制', 'copy', () => copy(selected), 'Ctrl C', !selected)
    }
    if (!field?.readOnly) add('粘贴', 'paste', async () => {
      const text = await navigator.clipboard.readText()
      if (text) insert(text)
    }, 'Ctrl V')
    add('全选', 'select', () => editor ? editor.selectAll() : field?.select(), 'Ctrl A')
    if (editor) actions.insert.forEach(([icon, label, run], i) =>
      add(label.startsWith('插入') ? label : '插入' + label, icon, run, undefined, false, i === 0))
    if (editor) add('在笔记中查找', 'find', () => editor.command('search'), 'Ctrl F', false, true)
    return items
  }
  if (selected) add('复制所选文字', 'copy', () => copy(selected), 'Ctrl C')
  if (link) {
    add('打开链接', 'link', () => link.click())
    add('复制链接', 'copy', () => copy(link.href))
  }
  if (row) {
    const name = row.querySelector('strong')?.textContent || row.textContent || ''
    const outline = row.matches('.outline-jump,.outline-root')
    add(outline ? '跳转到章节' : '打开笔记', 'page', () => row.click())
    add('复制标题', 'copy', () => copy(name))
  }
  if (target.closest('.dialog,.search-layer,.menu')) {
    if (!items.length) add('关闭浮层', 'close', () =>
      requestAnimationFrame(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))))
    return items
  }
  if (!row && actions.create) add('新建笔记', 'new', () => actions.create?.())
  add('搜索笔记', 'find', actions.search, 'Ctrl K', false, !!items.length)
  if (!row) add('切换明暗', 'moon', actions.theme)
  return items
}

export default function ContextMenu(actions: Actions) {
  const current = useRef(actions)
  useLayoutEffect(() => { current.current = actions })
  const popup = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef(0)
  const submenu = useRef<HTMLDivElement>(null)
  const [branch, setBranch] = useState<{ item: MenuItem; row: HTMLElement }>()
  useLayoutEffect(() => {
    const el = submenu.current
    if (!branch || !el || !popup.current) return
    const parent = popup.current.getBoundingClientRect()
    const row = branch.row.getBoundingClientRect()
    const x = parent.right + el.offsetWidth < innerWidth ? parent.right - 2 : parent.left - el.offsetWidth + 2
    el.style.left = Math.max(6, x) + 'px'
    el.style.top = Math.max(6, Math.min(row.top - 5, innerHeight - el.offsetHeight - 6)) + 'px'
  }, [branch])
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; treeTarget?: HTMLElement }>()
  useLayoutEffect(() => {
    const el = popup.current
    if (!menu || !el) return
    el.style.left = Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + 'px'
    el.style.top = Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + 'px'
    const row = menu.treeTarget?.closest('[data-book],[data-note-id]')
    row?.setAttribute('data-menu-open', '')
    return () => row?.removeAttribute('data-menu-open')
  }, [menu])
  useEffect(() => {
    let timer = 0
    let touch: PointerEvent | undefined
    let held = false
    let manuscript: Element | null = null
    let scrollTop = 0
    const cancel = () => { clearTimeout(timer); touch = undefined }
    const hide = () => { cancel(); clearTimeout(hoverTimer.current); setBranch(undefined); setMenu(undefined) }
    const inside = (e: Event) => e.target instanceof Node && (popup.current?.contains(e.target) || submenu.current?.contains(e.target))
    function open(target: EventTarget | null, x: number, y: number, longPress = false) {
      if (!(target instanceof Element)) return
      const el = target instanceof HTMLElement ? target : target.closest('svg')?.parentElement
      if (!el || el.closest('.context-menu')) return
      if (el.closest('.cm-content') && !el.closest('[data-object]')) current.current.writer.current?.selectWordAt(x, y, !longPress)
      manuscript = el.closest('.manuscript')
      scrollTop = manuscript?.scrollTop ?? 0
      current.current.dismissTools()
      const items = current.current.treeMenu(el)
      setMenu(items ? { x, y, items, treeTarget: el } : { x, y, items: itemsFor(el, current.current) })
    }
    // WebView can send contextmenu after pointercancel. Let native text selection
    // handle both paths, while keeping object and file actions in the app.
    function nativeText(target: EventTarget | null) {
      return target instanceof Element && target.closest('.desk[data-phone]') &&
        target.closest('.reading-room,input,textarea') && !target.closest('[data-object]')
    }
    function context(e: MouseEvent) {
      if (nativeText(e.target)) return
      e.preventDefault()
      const longPress = !!touch
      cancel()
      if (!held) open(e.target, e.clientX, e.clientY, longPress)
      if (longPress) held = true
    }
    function down(e: PointerEvent) {
      held = false
      if (inside(e)) return
      hide()
      if (e.pointerType !== 'touch' || !e.isPrimary || nativeText(e.target)) return
      touch = e
      timer = window.setTimeout(() => {
        held = true
        open(e.target, e.clientX, e.clientY, true)
      }, 480)
    }
    function move(e: PointerEvent) {
      if (touch && Math.hypot(touch.clientX - e.clientX, touch.clientY - e.clientY) > 9) cancel()
    }
    function click(e: MouseEvent) {
      if (held && e.detail > 0 && !inside(e)) {
        e.preventDefault()
        e.stopPropagation()
        held = false
        return
      }
      const trigger = e.target instanceof Element && e.target.closest('.volumes .tree-more')
      if (trigger) {
        const box = trigger.getBoundingClientRect()
        open(trigger, box.right, box.top)
      }
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault()
        const el = document.activeElement || document.body
        const box = el.getBoundingClientRect()
        open(el, box.left + 12, box.top + 24)
        return
      }
      if (!popup.current) return
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        hide()
        return
      }
      if (e.key === 'ArrowLeft' && submenu.current) {
        e.preventDefault()
        e.stopPropagation()
        setBranch(undefined)
        return
      }
      const list = Array.from((submenu.current ?? popup.current).querySelectorAll<HTMLButtonElement>('button:enabled'))
      if (!list.length) return
      const index = list.findIndex(button => button.hasAttribute('data-active'))
      if (e.key === 'ArrowRight' && list[index]?.hasAttribute('aria-haspopup')) {
        e.preventDefault()
        e.stopPropagation()
        list[index].click()
      } else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Enter') list[Math.max(0,index)].click()
        else {
          const next = e.key === 'ArrowDown' ? (index + 1) % list.length : (index <= 0 ? list.length : index) - 1
          list[index]?.removeAttribute('data-active')
          list[next].setAttribute('data-active','')
          list[next].scrollIntoView({ block: 'nearest' })
        }
      } else hide()
    }
    const scroll = (e: Event) => {
      // A scroll from before the context click may still be queued.
      if (!touch && manuscript && e.target === manuscript && manuscript.scrollTop === scrollTop) return
      if ((popup.current || touch) && !inside(e)) hide()
    }
    const controller = new AbortController()
    const { signal } = controller
    const opts = { capture: true, signal }
    window.addEventListener('contextmenu', context, opts)
    window.addEventListener('dragstart', hide, opts)
    window.addEventListener('pointerdown', down, opts)
    window.addEventListener('pointermove', move, opts)
    window.addEventListener('pointercancel', cancel, opts)
    window.addEventListener('pointerup', cancel, opts)
    window.addEventListener('click', click, opts)
    window.addEventListener('keydown', key, opts)
    window.addEventListener('scroll', scroll, opts)
    window.addEventListener('resize', hide, { signal })
    window.addEventListener('blur', hide, { signal })
    return () => { cancel(); clearTimeout(hoverTimer.current); controller.abort() }
  }, [])
  if (!menu) return null
  const panel = (items: MenuItem[], child = false) => (
    <div ref={child ? submenu : popup} className="context-menu" role="menu" aria-label={child ? branch?.item.label : '快捷操作'}
      onPointerEnter={() => clearTimeout(hoverTimer.current)}
      onMouseDown={e => e.preventDefault()}>
      {items.map(item => (
        <button key={item.label} role="menuitem" data-kind={item.icon} disabled={item.disabled}
          aria-haspopup={item.children ? 'menu' : undefined}
          aria-expanded={item.children ? branch?.item === item : undefined}
          onPointerEnter={e => {
            if (child || e.pointerType !== 'mouse') return
            clearTimeout(hoverTimer.current)
            const next = item.children && !item.disabled ? { item, row: e.currentTarget } : undefined
            // Allow diagonal travel from the parent row into a tall submenu.
            if (branch) hoverTimer.current = window.setTimeout(() => setBranch(next), 220)
            else if (next) setBranch(next)
          }}
          className={item.divider ? 'separator' : ''} onClick={async e => {
            clearTimeout(hoverTimer.current)
            if (item.children) return setBranch({ item, row: e.currentTarget })
            setBranch(undefined)
            setMenu(undefined)
            // Autosave and sync can change the target while its menu is open.
            const target = menu.treeTarget
            if (target && !target.isConnected) return
            const action = target ? current.current.treeMenu(target)?.find(i => i.label === item.label) : item
            if (!action || action.disabled) return
            try { await action.run() } catch { current.current.notify('无法访问剪贴板，请使用系统快捷键') }
          }}>
          <Ink name={item.icon} size={16} />
          {item.label}
          {item.children && <Ink name="right" size={14} style={{ marginLeft: 'auto' }} />}
          {item.key && <kbd>{item.key}</kbd>}
        </button>
      ))}
    </div>
  )
  return createPortal(<>{panel(menu.items)}{branch?.item.children && panel(branch.item.children, true)}</>, document.body)
}
