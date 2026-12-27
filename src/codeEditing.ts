import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState } from '@codemirror/state'
import { EditorView, keymap, showTooltip, tooltips, WidgetType } from '@codemirror/view'
import { matchLanguages } from './codeLanguages'

// Use Markdown's actual closing mark, including longer fences and literal shorter runs inside.
export function fenceAt(state: EditorState, pos: number) {
  const { doc } = state
  const side = pos < doc.length && pos === doc.lineAt(pos).from ? 1 : -1
  let block = syntaxTree(state).resolve(pos, side)
  while (block.parent && block.name !== 'FencedCode') block = block.parent
  if (block.name !== 'FencedCode') return null
  const first = doc.lineAt(block.from)
  const open = block.firstChild!
  if (block.parent?.name !== 'Document' || first.text.slice(0, block.from - first.from).trim()) return null
  const last = block.lastChild!
  const close = last.name === 'CodeMark' && last.from > open.from ? doc.lineAt(last.from) : null
  return { first, close, marker: state.sliceDoc(first.from, open.to), start: open.to, end: block.to }
}

type Fence = NonNullable<ReturnType<typeof fenceAt>>
type Menu = { from: number; matches: string[][]; index: number }
const select = StateEffect.define<number | null>()

function suggestions(state: EditorState): Menu | null {
  const { head, empty } = state.selection.main
  const line = state.doc.lineAt(head)
  if (!empty || head !== line.to || !/^ {0,3}(`{3,}|~{3,})[ \t]*[\w+#.-]*$/.test(line.text)) return null
  const fence = fenceAt(state, head)
  if (!fence || fence.first.from !== line.from) return null
  const query = state.sliceDoc(fence.start, head).trim().toLowerCase()
  const matches = matchLanguages(query)
  return matches.length ? { from: head - query.length, matches, index: query ? 0 : -1 } : null
}

function menuDOM(view: EditorView, menu: Menu) {
  const dom = document.createElement('div')
  dom.className = 'code-language'
  const list = dom.appendChild(document.createElement('div'))
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', '代码语言')
  menu.matches.forEach(([name, ...aliases], i) => {
    const option = list.appendChild(document.createElement('div'))
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', String(i === menu.index))
    option.append(name)
    option.appendChild(document.createElement('small')).textContent = aliases.join(' · ')
    option.onmousedown = e => e.preventDefault()
    option.onclick = () => enterFence(view, name)
  })
  return {
    dom,
    mount() {
      const item = list.children[menu.index] as HTMLElement | undefined
      if (item) list.scrollTop = item.offsetTop - list.clientHeight / 2
    },
  }
}

const menuField = StateField.define<Menu | null>({
  create: () => null,
  update(menu, tr) {
    for (const effect of tr.effects) {
      if (effect.is(select)) return menu && effect.value !== null ? { ...menu, index: effect.value } : null
    }
    if (tr.docChanged) return tr.isUserEvent('input.type') || tr.isUserEvent('delete.backward')
      ? suggestions(tr.state) : null
    return tr.selection ? null : menu
  },
  provide: field => showTooltip.from(field, menu => menu && {
    pos: menu.from, create: view => menuDOM(view, menu),
  }),
})

function enterFence(view: EditorView, language?: string) {
  const { state } = view
  const { head, empty } = state.selection.main
  if (!empty || view.composing || state.readOnly) return false
  const fence = fenceAt(state, head)
  if (!fence) return false
  const { first, close, marker, end } = fence
  const line = state.doc.lineAt(head)
  if (head !== line.to) return false
  if (line.from !== first.from) {
    if (close?.from === line.from) return exitFence(view, fence)
    const atEnd = close ? line.to + 1 === close.from : head === end
    if (!atEnd || line.text.trim()) return false
    return exitFence(view, fence, line.from)
  }

  const menu = state.field(menuField)
  const name = language ?? menu?.matches[menu.index]?.[0]
  const from = name && menu ? menu.from : head
  const info = name ?? ''
  const suffix = close ? (close.from === head + 1 ? '\n' : '') : '\n\n' + marker
  view.dispatch({
    changes: { from, to: head, insert: info + suffix },
    selection: { anchor: from + info.length + 1 },
    effects: select.of(null), scrollIntoView: true, userEvent: 'input.code',
  })
  view.focus()
  return true
}

function exitFence(view: EditorView, fence: Fence, blank?: number) {
  const { first, close, marker, end } = fence
  const { doc } = view.state
  const changes = []
  if (close && blank !== undefined && blank > first.to + 1)
    changes.push({ from: blank - 1, to: close.from - 1, insert: '' })
  const from = close?.to ?? blank ?? end
  const closing = close ? '' : (blank === undefined ? '\n' : '') + marker
  const after = close?.to ?? end
  // Live view renders the first intervening blank as spacing. Leave a writable
  // line before any following paragraph, even if it starts with another block.
  const next = after < doc.length ? doc.lineAt(after + 1) : null
  const gap = next && !next.text.trim() ? next.to : after
  const needsLine = !next || (gap < doc.length && doc.lineAt(gap + 1).text !== '')
  changes.push({ from, to: after, insert: closing })
  if (needsLine) changes.push({ from: gap, insert: gap === after && next ? '\n\n' : '\n' })
  const anchor = view.state.changes(changes).mapPos(gap, 1) + (needsLine || gap === doc.length ? 0 : 1)
  view.dispatch({ changes, selection: { anchor }, effects: select.of(null), scrollIntoView: true, userEvent: 'input.code' })
  view.focus()
  return true
}

export const codeEditing = [
  tooltips({
    tooltipSpace(view) {
      const bounds = view.dom.closest('.manuscript')!.getBoundingClientRect()
      return {
        left: Math.max(0, bounds.left), right: Math.min(innerWidth, bounds.right),
        top: Math.max(0, bounds.top), bottom: Math.min(innerHeight, bounds.bottom),
      }
    },
  }),
  menuField,
  EditorView.domEventHandlers({
    blur(_, view) {
      if (view.state.field(menuField)) view.dispatch({ effects: select.of(null) })
    },
  }),
  keymap.of([
    ...['ArrowDown', 'ArrowUp'].map((key, i) => ({
      key, run(view: EditorView) {
        const menu = view.state.field(menuField)
        if (!menu || view.composing) return false
        const count = menu.matches.length
        const index = i ? (Math.max(0, menu.index) + count - 1) % count : (menu.index + 1) % count
        view.dispatch({ effects: select.of(index) })
        return true
      },
    })),
    { key: 'Escape', run(view) {
      if (!view.state.field(menuField)) return false
      view.dispatch({ effects: select.of(null) })
      return true
    } },
    { key: 'Tab', run: view => !!view.state.field(menuField) && enterFence(view) },
    { key: 'Enter', run: view => enterFence(view) },
  ]),
]

export class CodeActions extends WidgetType {
  eq() { return true }
  toDOM(view: EditorView) {
    // CodeMirror measures the replacement at the caret when the language is empty.
    // Keep its root in the text flow and position only the copy button on the right.
    const anchor = document.createElement('span')
    anchor.className = 'code-fence-anchor'
    const bar = anchor.appendChild(document.createElement('span'))
    bar.className = 'code-actions'
    bar.onmousedown = e => e.preventDefault()
    const copy = bar.appendChild(document.createElement('button'))
    copy.type = 'button'
    copy.title = '复制代码'
    copy.setAttribute('aria-label', copy.title)
    copy.textContent = '复制'
    copy.setAttribute('aria-live', 'polite')
    let timer: number
    copy.onclick = async () => {
      const fence = fenceAt(view.state, view.posAtDOM(anchor))
      if (!fence) return
      const from = fence.first.to + 1
      const to = fence.close ? fence.close.from - 1 : fence.end
      try {
        await navigator.clipboard.writeText(to > from ? view.state.sliceDoc(from, to) : '')
        copy.textContent = '已复制'
      } catch {
        copy.textContent = '复制失败'
      }
      clearTimeout(timer)
      timer = window.setTimeout(() => copy.textContent = '复制', 1800)
    }
    return anchor
  }
}
