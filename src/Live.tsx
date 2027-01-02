import { createRoot, type Root } from 'react-dom/client'
import { StateEffect, StateField, RangeSet, Transaction, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import Markdown, { escapedImageSource } from './Markdown'
import Formula from './Formula'
import { detailsSections, detailsStart, revealSection } from './details'
import { headings } from './Outline'
import { inlineMarker, inlinePairs } from './inlineFormat'
import { CodeActions, fenceAt } from './codeEditing'

// A cell owns native text editing while focused. Commit just its content,
// preserving the table delimiters, whitespace, alignment and adjacent cells.
function editTable(host: HTMLElement, view: EditorView, source: string) {
  const lines = source.split('\n')
  const table = host.querySelector('table')
  if (!table) return
  const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th,td'))
  cells.forEach((cell, index) => {
    const row = (cell.parentElement as HTMLTableRowElement).rowIndex
    const lineIndex = row === 0 ? 0 : row + 1
    const line = lines[lineIndex]
    if (!line) return
    const pipes = [...line.matchAll(/(?<!\\)\|/g)].map((m) => m.index!)
    if (!line.trimStart().startsWith('|')) pipes.unshift(-1)
    if (!line.trimEnd().endsWith('|')) pipes.push(line.length)
    const left = pipes[cell.cellIndex],
      right = pipes[cell.cellIndex + 1]
    if (left === undefined || right === undefined) return
    const raw = line.slice(left + 1, right)
    const original = cell.textContent || ''
    let cancelled = false
    cell.contentEditable = 'plaintext-only'
    cell.spellcheck = false
    cell.tabIndex = 0
    cell.setAttribute('aria-label', '第' + (row + 1) + '行第' + (cell.cellIndex + 1) + '列')
    cell.onfocus = () => {
      cancelled = false
    }
    cell.onkeydown = (e) => {
      e.stopPropagation()
      if (e.ctrlKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        const range = document.createRange()
        range.selectNodeContents(cell)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        return
      }
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancelled = true
        cell.blur()
      } else if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault()
        const next = index + (e.shiftKey ? -1 : 1)
        const origin = view.posAtDOM(host)
        if (e.key === 'Enter' && next === cells.length) {
          const selection = window.getSelection()
          if (selection?.isCollapsed && selection.anchorNode && cell.contains(selection.anchorNode)) {
            const tail = document.createRange()
            tail.selectNodeContents(cell)
            tail.setStart(selection.anchorNode, selection.anchorOffset)
            if (!tail.toString().trim()) {
              // Blur commits the cell and can change the table's length.
              const lastLine = view.state.doc.lineAt(origin).number + lines.length - 1
              cell.blur()
              const doc = view.state.doc
              const end = doc.line(lastLine).to
              let blanks = 0
              while (blanks < 2 && lastLine + blanks < doc.lines &&
                !doc.line(lastLine + blanks + 1).text.trim()) blanks++
              view.dispatch({
                changes: { from: end, insert: '\n'.repeat(2 - blanks) },
                selection: { anchor: blanks === 2 ? doc.line(lastLine + 2).from : end + 2 },
                scrollIntoView: true,
              })
              view.focus()
              return
            }
          }
        }
        cell.blur()
        requestAnimationFrame(() => {
          const current = Array.from(view.dom.querySelectorAll<HTMLElement>('.typeset')).find(
            (n) => view.posAtDOM(n) === origin,
          )
          const item = current?.querySelectorAll<HTMLElement>('th,td')[next]
          if (item) item.focus()
          else view.focus()
        })
      } else if (e.ctrlKey && ['s', '/'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        cell.blur()
        requestAnimationFrame(() =>
          window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: true })),
        )
      }
    }
    cell.onblur = () => {
      const value = (cell.innerText || '').replace(/[\r\n]+/g, ' ').trim()
      if (cancelled || value === original.trim()) {
        if (cancelled && cell.textContent !== original) cell.textContent = original
        return
      }
      const offset =
        view.posAtDOM(host) + lines.slice(0, lineIndex).reduce((n, s) => n + s.length + 1, 0) + left + 1
      const text = value.replace(/\|/g, '\\|')
      const insert = original && raw.includes(original) ? raw.replace(original, () => text) : ' ' + text + ' '
      view.dispatch({ changes: { from: offset, to: offset + raw.length, insert }, userEvent: 'input.table' })
    }
  })
}
const imageStart = /^(?:!\[|<img\s)/i

function insideImage(state: EditorState, from: number, to: number, exposed = false) {
  const selection = state.selection.main
  return !state.readOnly && selection.from >= from && selection.to <= to &&
    (exposed || !selection.empty || (selection.head > from && selection.head < to))
}

// CodeMirror drops widgets outside the viewport and can transfer a DOM node
// between equal widget instances. Own roots by DOM node, not by descriptor.
type Mounted = { node: HTMLElement; root: Root; view: EditorView; widget: Typeset }
const mounted = new WeakMap<HTMLElement, Mounted>()
const recycled = new WeakMap<EditorView, Mounted[]>()
const previews = ViewPlugin.define(view => {
  const pool: Mounted[] = []
  recycled.set(view, pool)
  return {
    destroy() {
      recycled.delete(view)
      queueMicrotask(() => pool.splice(0).forEach(item => item.root.unmount()))
    },
  }
})

function formula(text: string, inline: boolean) {
  const delimiter = inline ? 1 : 2
  const Wrapper = inline ? 'span' : 'div'
  return <Wrapper className="notes-markdown notes-markdown--preview">
    <Formula text={text.slice(delimiter, -delimiter)} display={!inline} />
  </Wrapper>
}

class Typeset extends WidgetType {
  constructor(
    readonly text: string,
    readonly inline = false,
    readonly exposed = false,
  ) {
    super()
  }
  eq(other: Typeset) {
    return this.text === other.text && this.inline === other.inline && this.exposed === other.exposed
  }
  toDOM(view: EditorView) {
    const pool = recycled.get(view)
    const match = pool?.findIndex(item => this.eq(item.widget)) ?? -1
    if (pool && match >= 0) return pool.splice(match, 1)[0].node
    const node = document.createElement(this.inline ? 'span' : 'div')
    node.className = this.inline ? 'typeset inline' : 'typeset'
    const equation = this.text.startsWith('$')
    const diagram = diagramHeader.test(this.text.split('\n', 1)[0])
    const kind = detailsStart.test(this.text) ? '折叠块' : diagram ? 'Mermaid' : this.text.startsWith('$') ? '公式' :
      imageStart.test(this.text) ? '图片' : this.text.includes('|') ? '表格' : ''
    const image = kind === '图片'
    const table = kind === '表格'
    const run = (action: string, row = 0, column = 0, replacement?: string) => {
      if (!node.isConnected || view.state.readOnly) return
      const from = view.posAtDOM(node)
      const value = this.text
      const to = from + value.length
      if (view.state.sliceDoc(from, to) !== value) return
      if (image && (action === 'source' || action === 'replace')) {
        const insert = replacement ?? value
        view.dispatch({
          changes: insert === value ? undefined : { from, to, insert },
          selection: { anchor: from, head: from + insert.length },
          userEvent: insert === value ? 'select' : 'input.image',
          scrollIntoView: true,
        })
        view.focus()
        return
      }
      if (action === 'select') return node.focus({ preventScroll: true })
      if (action === 'edit') {
        if (equation) {
          const offset = this.inline ? 1 : value.startsWith('$$\n') ? 3 : 2
          view.dispatch({ selection: { anchor: from + offset }, scrollIntoView: true })
          view.focus()
          return
        }
        if (diagram) {
          const first = view.state.doc.lineAt(from)
          const empty = first.to + 1 === view.state.doc.lineAt(to).from
          view.dispatch({
            changes: empty ? { from: first.to, insert: '\n' } : undefined,
            selection: { anchor: first.to + 1 },
            scrollIntoView: true,
          })
          view.focus()
          return
        }
        view.dom.dispatchEvent(new CustomEvent('notes:edit-block', { bubbles: true, detail: { from, value, table } }))
        return
      }
      if (action === 'delete') {
        const end = !this.inline && view.state.sliceDoc(to, to + 1) === '\n' ? to + 1 : to
        view.dispatch({ changes: { from, to: end, insert: '' }, selection: { anchor: from }, userEvent: 'delete.selection' })
      } else if (table) {
        const lines = value.split('\n')
        const columns = node.querySelectorAll('thead th').length
        if (!columns) return
        const blank = '|' + '  |'.repeat(columns)
        if (action === 'row' || action === 'above' || action === 'below') {
          row = action === 'row' ? lines.length - 1 : row + Number(action === 'below')
          // Markdown keeps the alignment rule between the header and the first body row.
          if (row === 0) lines.splice(0, 2, blank, lines[1], lines[0])
          else lines.splice(row + 1, 0, blank)
        } else if (action === 'column' || action === 'left' || action === 'right') {
          column = action === 'column' ? columns : column + Number(action === 'right')
          lines.forEach((line, i) => {
            const cells = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/)
            while (cells.length < columns) cells.push('  ')
            cells.splice(column, 0, i === 1 ? ' --- ' : '  ')
            lines[i] = '|' + cells.join('|') + '|'
          })
        } else return
        view.dispatch({ changes: { from, to, insert: lines.join('\n') }, userEvent: 'input.table' })
        requestAnimationFrame(() => {
          const updated = Array.from(view.dom.querySelectorAll<HTMLElement>('[data-object="表格"]')).find(
            el => view.posAtDOM(el) === from,
          )
          updated?.querySelector('table')?.rows[row]?.cells[column]?.focus()
        })
      }
      view.focus()
    }
    if (kind && !view.state.readOnly) {
      node.dataset.object = kind
      node.tabIndex = 0
      node.setAttribute('role', 'group')
      node.setAttribute('aria-label', kind + '，按 Enter 编辑，按 Delete 删除')
      node.addEventListener('notes:object', e => {
        const detail = (e as CustomEvent).detail
        if (detail.action === 'read') detail.source = this.text
        else run(detail.action, detail.row, detail.column, detail.replacement)
      })
      if (image || equation) node.onmousedown = e => e.preventDefault()
      node.onclick = e => {
        if ((e.target as Element).closest('button, a, td, th, summary')) return
        if (image) return run('source')
        if (diagram || equation) return run('edit')
        node.focus({ preventScroll: true })
        if (e.detail === 2) run('edit')
      }
      node.onkeydown = e => {
        if (e.target !== node || e.isComposing) return
        e.stopPropagation()
        if (['Delete', 'Backspace', 'Enter', 'Escape'].includes(e.key)) {
          e.preventDefault()
          if (e.key === 'Escape') view.focus()
          else run(e.key === 'Enter' ? 'edit' : 'delete')
        }
      }
    }
    const control = (action: string, label: string, text: string) => (
      <button type="button" className={'object-' + action} title={label} aria-label={label}
        onMouseDown={e => e.preventDefault()} onClick={() => run(action)}>{text}</button>
    )
    if (kind === '折叠块') node.addEventListener('toggle', () => {
      if (node.isConnected) view.requestMeasure()
    }, true)
    const root = createRoot(node)
    mounted.set(node, { view, root, node, widget: this })
    root.render(<>
      {kind === '公式' ? formula(this.text, this.inline) : <Markdown body={this.text} preview />}
      {kind && !view.state.readOnly && <>
        <span className="object-tools">
          {table && control('select', '选中表格', '选中')}
          {control('edit', (table ? '调整' : '编辑') + kind, table ? '调整' : '编辑')}
          {control('delete', '删除' + kind, '删除')}
        </span>
      </>}
    </>)
    if (table) {
      const observer = new MutationObserver(() => {
        if (!node.querySelector('.notes-markdown')) return
        observer.disconnect()
        editTable(node, view, this.text)
      })
      observer.observe(node, { childList: true, subtree: true })
    }
    return node
  }
  destroy(node: HTMLElement) {
    const entry = mounted.get(node)
    if (!entry) return
    const pool = recycled.get(entry.view)
    if (pool && (node.dataset.object === '公式' || node.dataset.object === '图片')) {
      pool.push(entry)
      if (pool.length <= 32) return
      const expired = pool.shift()!
      queueMicrotask(() => expired.root.unmount())
    } else queueMicrotask(() => entry.root.unmount())
  }
}
class Task extends WidgetType {
  constructor(readonly checked: boolean) {
    super()
  }
  eq(other: Task) {
    return other.checked === this.checked
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.checked
    box.setAttribute('aria-label', '切换任务完成状态')
    box.onclick = () => {
      const pos = view.posAtDOM(box)
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? ' ' : 'x' } })
    }
    return box
  }
}

class ParagraphGap extends WidgetType {
  constructor(readonly quoted = false) { super() }
  toDOM() {
    const node = document.createElement('div')
    if (this.quoted) node.hidden = true
    else node.className = 'ink-space'
    node.setAttribute('aria-hidden', 'true')
    return node
  }
  ignoreEvent() {
    return false
  }
}
const paragraphGap = Decoration.replace({ widget: new ParagraphGap(), block: true })
const quoteGap = Decoration.replace({ widget: new ParagraphGap(true), block: true })
// Non-inclusive boundaries keep text typed next to a gap editable after map().
const atomicGap = Decoration.mark({})

const diagramHeader = /^ {0,3}(?:`{3,}|~{3,})[ \t]*mermaid[ \t]*$/i

const displayFormula = /^\$\$[\s\S]*?\$\$$/

export function inBlockSource(state: EditorState, pos: number) {
  return !!fenceAt(state, pos) || !!formulaAt(state, pos, state.field(blocks, false)?.editing)
}

const finishFormula = StateEffect.define<null>()

function formulaAt(state: EditorState, head: number, active: number | null = null) {
  let node = syntaxTree(state).resolveInner(head, active !== null && head > active ? -1 : 1)
  while (node.parent && node.name !== 'Paragraph') node = node.parent
  if (node.name === 'Paragraph' && (active === node.from || (head > node.from && head < node.to)) &&
      state.sliceDoc(node.from, node.from + 2) === '$$' && displayFormula.test(state.sliceDoc(node.from, node.to))) {
    return node
  }
}

function blockSet(state: EditorState, editing: number | null = null, exposedAt?: number) {
  const { doc } = state
  const ranges: Range<Decoration>[] = []
  const exposed: Range<Decoration>[] = []
  let activeImage: { from: number; to: number } | undefined
  const block = (from: number, to: number) => {
    const text = state.sliceDoc(from, to)
    if (imageStart.test(text) && insideImage(state, from, to, exposedAt === from)) {
      activeImage = { from, to }
      // Keep the preview away from the editable line ending.
      exposed.push(Decoration.mark({ class: 'ink-image-source' }).range(from, to))
      exposed.push(Decoration.widget({
        widget: new Typeset(text, false, true), block: true, side: -1,
      }).range(from))
      return
    }
    ranges.push(
      Decoration.replace({ widget: new Typeset(text), block: true }).range(from, to),
    )
  }
  // One widget owns the entire disclosure, including any nested images,
  // formulas, tables and blank lines. Keep those ranges out of CodeMirror.
  const sections = detailsSections(doc.toString())
  let until = 0
  for (const { from, to } of sections) {
    if (from < until) continue
    block(from, to)
    until = to
  }
  let section = 0
  syntaxTree(state).iterate({
    enter(n) {
      while (section < sections.length && sections[section].to <= n.from) section++
      const inside = n.name !== 'Document' && section < sections.length && sections[section].from <= n.from
      if (inside && n.to < sections[section].to) return false
      // Nested blocks can share an end. Only the first blank after the outer block is spacing.
      if (n.type.is('Block') && n.to < doc.length && n.to !== n.node.parent?.to) {
        const end = doc.lineAt(n.to).to
        if (end < doc.length) {
          const next = doc.lineAt(end + 1)
          if (next.to < doc.length && /^[ \t]*$/.test(next.text))
            ranges.push(paragraphGap.range(next.from, next.to))
          // A marker-only line separates quoted paragraphs in the source.
          // The two visible quote rows already provide the paragraph spacing.
          else if (n.name === 'Paragraph' && n.node.parent?.name === 'Blockquote' &&
            next.to < doc.length && /^ {0,3}>[ \t]*$/.test(next.text) &&
            /^ {0,3}>[ \t]*[^>\s]/.test(doc.line(next.number + 1).text))
            ranges.push(quoteGap.range(next.from, next.to))
        }
      }
      if (inside) return false
      const ownLine = (n.name === 'HTMLTag' || n.name === 'Image') &&
        doc.lineAt(n.from).from === n.from && doc.lineAt(n.to).to === n.to
      if (
        ((n.name === 'HTMLBlock' || (ownLine && n.name === 'HTMLTag')) &&
          /^<img\s+[^>]*>$/i.test(state.sliceDoc(n.from, n.to).trim())) ||
        n.name === 'Table' || n.name === 'HorizontalRule' || (ownLine && n.name === 'Image')
      ) {
        block(n.from, n.to)
        return false
      }
      if (n.name === 'FencedCode') {
        const first = state.doc.lineAt(n.from)
        if (first.from !== editing && diagramHeader.test(first.text) && fenceAt(state, n.from)?.close) {
          block(first.from, n.to)
        }
        return false
      }
      if (n.name === 'Paragraph') {
        if (!['<', '$', '!'].includes(state.sliceDoc(n.from, n.from + 1))) return
        const body = state.sliceDoc(n.from, n.to)
        if (escapedImageSource(body) || /^<img\s+[^>]*>$/i.test(body.trim()) ||
            (editing !== n.from && displayFormula.test(body))) {
          block(n.from, n.to)
          return false
        }
      }
    },
  })
  // A paragraph break deletes as one unit. Before an extra empty line, delete only one newline.
  const atomic = ranges.map(r => {
    if (r.value !== paragraphGap && r.value !== quoteGap) return r
    const extra = doc.sliceString(r.to + 1, r.to + 2) === '\n'
    return atomicGap.range(r.from - 1, extra ? r.to : r.to + 1)
  })
  return {
    editing, activeImage,
    decorations: Decoration.set(ranges.concat(exposed), true),
    atomic: Decoration.set(atomic, true),
  }
}
// A change within the same plain paragraph cannot affect the other block
// widgets. Check both syntax trees, since edits can create fences and tables.
function paragraphEdit(tr: Transaction, decorations: ReturnType<typeof Decoration.set>) {
  let simple = true
  function paragraph(state: EditorState, from: number, to: number) {
    const line = state.doc.lineAt(from)
    if (to > line.to || !line.length || /!\[|<|\$\$/.test(line.text)) return null
    let node = syntaxTree(state).resolve(line.from, 1)
    while (node.parent && node.parent.name !== 'Document') node = node.parent
    return node.name === 'Paragraph' && node.from === line.from && node.to === line.to ? node : null
  }
  tr.changes.iterChangedRanges((a, b, c, d) => {
    if (!simple) return
    // An edit made in a block dialog may change just one paragraph within
    // the widget. Its preview must then receive the new Markdown too.
    decorations.between(a, b, (from, to, decoration) => {
      if (from < b && to > a && decoration.spec.widget instanceof Typeset) simple = false
    })
    if (!simple) return
    const before = paragraph(tr.startState, a, b)
    const after = paragraph(tr.state, c, d)
    if (!before || !after || tr.changes.mapPos(before.from, -1) !== after.from ||
        tr.changes.mapPos(before.to, 1) !== after.to) simple = false
  })
  return simple
}

const blocks = StateField.define<ReturnType<typeof blockSet>>({
  create: blockSet,
  update(v, tr) {
    const a = tr.startState,
      b = tr.state
    let editing = v.editing
    if (tr.docChanged && !v.activeImage && editing === null && paragraphEdit(tr, v.decorations)) {
      return { ...v, decorations: v.decorations.map(tr.changes), atomic: v.atomic.map(tr.changes) }
    }
    if (tr.selection || tr.docChanged) {
      const { head } = b.selection.main
      const fence = fenceAt(b, head)
      // Keep diagram previews intact when the caret is on the outside edge.
      editing = fence && head > fence.first.from && head < fence.end && diagramHeader.test(fence.first.text)
        ? fence.first.from : formulaAt(b, head, editing)?.from ?? null
    }
    if (tr.effects.some(effect => effect.is(finishFormula))) editing = null
    if (tr.selection && !tr.docChanged) {
      const { from } = b.selection.main
      const active = v.activeImage
      if (active && !insideImage(b, active.from, active.to, true)) return blockSet(b, editing)
      let reveal = false
      v.decorations.between(from, from, (start, end, decoration) => {
        const widget = decoration.spec.widget
        if (widget instanceof Typeset && imageStart.test(widget.text) && insideImage(b, start, end))
          reveal = true
      })
      if (reveal) return blockSet(b, editing)
    }
    if (editing !== v.editing || tr.docChanged || syntaxTree(a) !== syntaxTree(b)) {
      let exposedAt = v.activeImage && tr.changes.mapPos(v.activeImage.from)
      // Keep the caret visible after the closing delimiter of a newly inserted image.
      if (tr.docChanged && tr.selection?.main.empty) {
        const { head } = tr.selection.main
        const line = b.doc.lineAt(head)
        if (head === line.to && imageStart.test(line.text)) {
          tr.changes.iterChangedRanges((_a, _b, from, to) => {
            if (from <= line.from && to >= head) exposedAt = line.from
          })
        }
      }
      return blockSet(b, editing, exposedAt)
    }
    return v
  },
  provide: (f) => [
    EditorView.decorations.from(f, v => v.decorations),
    EditorView.atomicRanges.of(view => view.state.field(f).atomic),
  ],
})

// An outline jump must place the caret outside an atomic widget. Once the
// editor has scrolled it into view, reveal the actual heading inside it.
export function sectionAnchor(view: EditorView, pos: number) {
  let anchor = pos
  view.state.field(blocks, false)?.decorations.between(pos, pos, (from, to, decoration) => {
    const widget = decoration.spec.widget
    if (pos <= from || pos >= to || !(widget instanceof Typeset) || !detailsStart.test(widget.text)) return
    const { doc } = view.state
    const line = doc.lineAt(pos).number - doc.lineAt(from).number + 1
    const index = headings(widget.text).findIndex(h => h.line === line)
    anchor = from
    requestAnimationFrame(() => {
      if (view.state.doc !== doc || !view.dom.isConnected) return
      const block = [...view.dom.querySelectorAll('[data-object="折叠块"]')].find(el => view.posAtDOM(el) === from)
      const target = block?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]
      if (target) revealSection(target)
    })
  })
  return anchor
}

function textStart(state: EditorState, pos: number) {
  const marker = syntaxTree(state).resolveInner(pos, 1)
  if (marker.name === 'ListMark') {
    const prefix = /^[ \t]+(?:\[[ xX]\] )?/.exec(state.sliceDoc(marker.to, state.doc.lineAt(pos).to))
    return marker.to + (prefix?.[0].length ?? 0)
  }
  if (marker.name === 'HeaderMark' || marker.name === 'QuoteMark')
    return marker.to + Number(state.sliceDoc(marker.to, marker.to + 1) === ' ')
  if (marker.name === 'CodeMark') return marker.to
  return pos
}

// Keyboard motion already skips atomic ranges. Runs for pointer clicks, undo, and selections carried over from source.
export function skipParagraphGaps(transactions: readonly Transaction[], view: EditorView) {
  const tr = transactions.at(-1)
  const field = tr?.state.field(blocks, false)
  if (!tr || !field) return view.update(transactions)
  const { head, anchor, empty } = tr.newSelection.main
  const startHead = tr.startState.selection.main.head
  const pointer = tr.isUserEvent('select.pointer')
  let target = head
  field.decorations.between(Math.max(0, head - 1), head, (from, to, value) => {
    if (value !== paragraphGap && value !== quoteGap) return
    // Stepping back from the visible text just past the break crosses the whole gap.
    const back =
      tr.isUserEvent('delete.backward') ||
      (!pointer && !tr.docChanged && startHead === textStart(tr.state, to + 1))
    if (head <= to) {
      if (back) target = from - 1
      else {
        target = to + 1
        if (empty) target = textStart(tr.state, target)
      }
    } else if (empty && head === to + 1) {
      const start = textStart(tr.state, head)
      if (start === head) return
      target = back ? from - 1 : start
    } else return
    // Land on the previous line when the next block is an object without a text caret.
    if (empty) field.decorations.between(target, target, () => { target = from - 1 })
  })
  if (target === head) return view.update(transactions)
  const move = tr.state.update({
    selection: { anchor: empty ? target : anchor, head: target },
    annotations: Transaction.addToHistory.of(false),
  })
  view.update([...transactions, move])
}

function layout(view: EditorView) {
  const { state } = view
  const out: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []
  function hide(from: number, to: number, widget?: WidgetType) {
    if (to > from) {
      const range = Decoration.replace({ widget }).range(from, to)
      out.push(range)
      atomic.push(range)
    }
  }
  function mark(name: string, from: number, to: number) {
    if (to > from) out.push(Decoration.mark({ class: 'ink-' + name }).range(from, to))
  }
  function line(name: string, pos: number) {
    out.push(Decoration.line({ class: 'ink-' + name }).range(pos))
  }
  const editing = state.field(blocks).editing
  const equation = editing === null ? undefined : formulaAt(state, state.selection.main.head, editing)
  for (const visible of view.visibleRanges) {
    const first = state.doc.lineAt(visible.from).number,
      last = state.doc.lineAt(visible.to).number
    for (let i = first; i <= last; i++) {
      const row = state.doc.line(i)
      if (equation && row.to >= equation.from && row.from <= equation.to) {
        line('formula-source', row.from)
        continue
      }

      if (row.text.includes('==') || row.text.includes('<u>')) {
        const tokens = []
        for (const match of row.text.matchAll(inlineMarker)) {
          const at = row.from + match.index
          let node = syntaxTree(state).resolve(at, 1)
          if (match[0] !== '==' && node.name !== 'HTMLTag') continue
          while (node.parent && !['InlineCode', 'FencedCode', 'CodeBlock', 'Table', 'Image',
            'HTMLBlock', 'URL', 'Escape'].includes(node.name)) node = node.parent
          if (!node.parent) tokens.push({ at, token: match[0] })
        }
        for (const { from, to, tag } of inlinePairs(tokens)) {
          const start = from + (tag === 'u' ? 3 : 2)
          if (start >= to) continue
          hide(from, start)
          mark(tag, start, to)
          hide(to, to + (tag === 'u' ? 4 : 2))
        }
      }

      // Chinese punctuation next to a Han character can prevent CommonMark
      // from recognizing Typora's bold spans. Keep the raw bytes intact.
      for (const match of row.text.matchAll(
        /(?<![\\*])\*\*([^*\n]*\p{P})\*\*(?!\*)/gu,
      )) {
        const from = row.from + match.index!,
          to = from + match[0].length
        let node = syntaxTree(state).resolveInner(from, 1)
        while (
          node.parent &&
          !['StrongEmphasis', 'InlineCode', 'CodeBlock', 'FencedCode', 'Table', 'Image', 'HTMLBlock'].includes(
            node.name,
          )
        )
          node = node.parent
        if (node.parent) continue
        hide(from, from + 2)
        mark('strong', from + 2, to - 2)
        hide(to - 2, to)
      }

      for (const m of row.text.matchAll(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]|\$([^$\n]+)\$/g)) {
        const start = row.from + m.index!,
          end = start + m[0].length
        let node = syntaxTree(state).resolveInner(start, 1)
        while (
          node.parent &&
          !['InlineCode', 'FencedCode', 'CodeBlock', 'Link', 'Table', 'Image'].includes(node.name)
        )
          node = node.parent
        if (node.parent) continue
        if (m[3] && state.selection.main.head > start && state.selection.main.head < end) continue
        if (m[3]) hide(start, end, new Typeset(m[0], true))
        else {
          const label = m[2] || m[1]
          const at = end - 2 - label.length
          hide(start, at)
          hide(end - 2, end)
          out.push(Decoration.mark({ class: 'ink-wiki', attributes: { 'data-note': m[1] } }).range(at, end - 2))
        }
      }
    }
    syntaxTree(state).iterate({
      ...visible,
      enter(node) {
        const { from, to, name } = node,
          first = state.doc.lineAt(from)

        if (name.startsWith('ATXHeading') || name.startsWith('SetextHeading')) {
          mark('h' + name.slice(-1), from, to)
          line('heading heading-' + name.slice(-1), first.from)
          // Earlier HTML pastes escaped numbered headings as "## 1\. Title".
          const number = /^(?:#{1,6}\s+)?(?:\*\*)?\d+(?=\\\.\s)/.exec(state.sliceDoc(from, first.to))
          if (number) hide(from + number[0].length, from + number[0].length + 1)
        }
        if (name === 'FencedCode') {
          const end = state.doc.lineAt(to).number
          const code = fenceAt(state, from)
          for (
            let i = Math.max(first.number, state.doc.lineAt(visible.from).number);
            i <= Math.min(end, last);
            i++
          ) {
            const row = state.doc.line(i)
            const fence = i === first.number || (code ? i === code.close?.number : i === end && /^\s*(\x60{3,}|~{3,})\s*$/.test(row.text))
            line(fence ? (i === first.number ? 'fence-start' : 'fence-end') : 'code-row', row.from)
            if (code && i === first.number) hide(row.from, code.start, new CodeActions())
            else if (fence) hide(row.from, code ? row.to : Math.min(row.to, row.from + 3))
            else {
              for (const match of row.text.matchAll(
                /"(?:[^"\\]|\\.)*"|'[^']*'|\/\/.*$|\b(?:func|return|const|var|let|def|if|else|for|in|import|from|class|public|void|async|await|function|true|false|null)\b|\b\d+\b/g,
              )) {
                const text = match[0],
                  at = row.from + match.index!
                mark(
                  text.startsWith('//')
                    ? 'comment'
                    : /^["']/.test(text)
                      ? 'string'
                      : /^\d/.test(text)
                        ? 'number'
                        : 'keyword',
                  at,
                  at + text.length,
                )
              }
            }
          }
          return false
        }
        if (name === 'Image') return false
        if (name === 'Table' || name === 'CodeBlock') {
          mark('code', from, to)
          return false
        }
        if (name === 'StrongEmphasis') mark('strong', from, to)
        if (name === 'Emphasis') mark('em', from, to)
        if (name === 'Strikethrough') mark('del', from, to)
        if (name === 'InlineCode') mark('code', from, to)
        if (name === 'TaskMarker') {
          hide(from, to, new Task(state.sliceDoc(from, to).toLowerCase() === '[x]'))
          return false
        }
        if (name === 'QuoteMark') {
          line('quote', first.from)
          hide(from, Math.min(first.to, to + Number(state.sliceDoc(to, to + 1) === ' ')))
        }
        if (name === 'ListMark') {
          if (/^\s*\[[ xX]\] /.test(state.sliceDoc(to, first.to))) hide(from, Math.min(to + 1, first.to))
          else if (to - from === 1) {
            hide(from, to)
            line('bullet', first.from)
          } else mark('number', from, to)
        }
        if (name === 'Link') {
          const close = node.node.getChildren('LinkMark')[1]
          if (close && state.sliceDoc(from, from + 1) === '[') {
            hide(from, from + 1)
            const url = node.node.getChild('URL')
            // Some exported tables of contents escape the opening parenthesis.
            const escaped = !url && to === close.to
              ? state.sliceDoc(to, state.doc.lineAt(to).to).match(/^\\\((#[^\s)]+)\)/)
              : null
            const href = url ? state.sliceDoc(url.from, url.to) : escaped?.[1]
            hide(close.from, to + (escaped?.[0].length ?? 0))
            if (href && close.from > from + 1)
              out.push(
                Decoration.mark({
                  class: 'ink-link',
                  attributes: { 'data-link': href },
                }).range(from + 1, close.from),
              )
            else mark('link', from + 1, close.from)
          } else mark('link', from, to)
          return false
        }
        if (['HeaderMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark'].includes(name)) {
          hide(
            from,
            Math.min(first.to, to + Number(name === 'HeaderMark' && state.sliceDoc(to, to + 1) === ' ')),
          )
        }
      },
    })
  }
  return { decorations: Decoration.set(out, true), atomic: Decoration.set(atomic, true) }
}
const inline = ViewPlugin.define(
  (view) => ({
    ranges: layout(view),
    update(u) {
      if (u.selectionSet || u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state) ||
          u.startState.field(blocks).editing !== u.state.field(blocks).editing)
        this.ranges = layout(u.view)
    },
  }),
  {
    decorations: (v) => v.ranges.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((v) => v.plugin(plugin)?.ranges.atomic ?? RangeSet.empty),
  },
)

// Clicks on chrome and empty space may leave the editor selection unchanged.
const blockClicks = ViewPlugin.define(view => {
  const finish = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element) || view.state.field(blocks).editing === null) return
    if (view.dom.contains(target) && target.closest('.ink-code-row, .ink-fence-start, .ink-fence-end, .code-language')) return
    const equation = formulaAt(view.state, view.state.selection.main.head, view.state.field(blocks).editing)
    if (equation) {
      if (view.dom.contains(target) && target.closest('.ink-formula-source')) return
      view.dispatch({ selection: { anchor: equation.to }, effects: finishFormula.of(null) })
      return
    }
    const fence = fenceAt(view.state, view.state.selection.main.head)
    if (fence?.close) view.dispatch({ selection: { anchor: fence.end } })
  }
  document.addEventListener('click', finish, true)
  return { destroy: () => document.removeEventListener('click', finish, true) }
})

// A native multiline insert can rewrite neighboring block widgets in the DOM.
// Apply the supplied text directly to the Markdown selection instead.
const blockInput = EditorView.domEventHandlers({
  beforeinput(event, view) {
    if (event.inputType !== 'insertText' || !event.data?.includes('\n') || !event.cancelable ||
        event.isComposing || view.state.readOnly || view.state.field(blocks).editing === null) return false
    event.preventDefault()
    view.dispatch(view.state.replaceSelection(event.data), { userEvent: 'input.type', scrollIntoView: true })
    return true
  },
})

export const live = [previews, blocks, inline, blockClicks, blockInput]
