import { useLayoutEffect, useRef, type RefObject } from 'react'
import { EditorView, drawSelection, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { EditorState, Compartment, Transaction } from '@codemirror/state'
import { markdownLanguage, markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { inBlockSource, live, sectionAnchor, skipParagraphGaps } from './Live'
import { codeEditing, fenceAt } from './codeEditing'
import { clipboardMarkdown } from './clipboard'
import { pasteImages } from './pasteImages'
import { isImage } from './image'
import { undo, redo, history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands'
import { noteSearch } from './noteSearch'
import { openSearchPanel, closeSearchPanel, searchKeymap } from '@codemirror/search'

export type SelectionMenu = { x: number; y: number; multiline: boolean }

export interface WriterHandle {
  applySyncedBody: (body: string) => void
  selectWordAt: (x: number, y: number, caretOnly?: boolean) => void
  selectedText: string
  selectAll: () => void
  insertText: (text: string) => void
  selectionStart: number
  selectionEnd: number
  replace: (value: string, start: number, end: number) => void
  jump: (line: number) => void
  command: (action: 'undo' | 'redo' | 'search') => void
  visibleLine: () => number
}

export default function Writer({
  source,
  onWiki,
  onSelection,
  onPosition,
  handle,
  value,
  onChange,
  format,
  onImage,
  notify,
}: {
  onPosition: (line: number, column: number) => void
  source: boolean
  onWiki: (title: string) => void
  onSelection: (pos: SelectionMenu | null) => void
  handle: RefObject<WriterHandle | null>
  value: string
  onChange: (text: string) => void
  format: (key: string) => void
  onImage: (file: File, pasted?: boolean) => void
  notify: (message: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const switchMode = useRef<((source: boolean) => void) | null>(null)
  useLayoutEffect(() => {
    switchMode.current?.(source)
  }, [source])
  const callbacks = useRef({ onChange, format, onImage, onWiki, onSelection, onPosition })
  callbacks.current = { onChange, format, onImage, onWiki, onSelection, onPosition }
  useLayoutEffect(() => {
    const mode = new Compartment()
    const pasted = pasteImages(notify)
    const multiSelection = new Compartment()
    let frame = 0
    const view = new EditorView({
      parent: root.current!,
      dispatchTransactions: skipParagraphGaps,
      state: EditorState.create({
        doc: value,
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          history(),
          noteSearch,
          EditorState.allowMultipleSelections.of(true),
          // Native selection follows the text and paints above code block backgrounds.
          // Only multiple ranges need CodeMirror's separate drawing layer.
          multiSelection.of([]),
          EditorState.transactionExtender.of(tr => {
            const multiple = tr.newSelection.ranges.length > 1
            if (multiple === (tr.startState.selection.ranges.length > 1)) return null
            return { effects: multiSelection.reconfigure(multiple ? drawSelection() : []) }
          }),
          EditorState.phrases.of({
            'current match': '当前匹配',
            'on line': '所在行',
            'replaced match on line $': '已替换第 $ 行的匹配项',
            'replaced $ matches': '已替换 $ 处',
          }),
          EditorView.lineWrapping,
          mode.of(source ? lineNumbers() : live),
          EditorView.contentAttributes.of({ 'aria-label': '笔记正文', spellcheck: 'false' }),
          placeholder('用 Markdown 书写，输入 [[文件名]] 插入双链…'),
          codeEditing,
          keymap.of([
            ...['b', 'i', '1', '2', '3', '4', '5', '6'].map((key) => ({
              key: 'Mod-' + key,
              run: () => {
                callbacks.current.format(key)
                return true
              },
            })),
            ...markdownKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
            // These shortcuts belong to the desk (link picker and source view).
            ...defaultKeymap.filter((k) => !['Shift-Mod-k', 'Mod-/'].includes(k.key ?? '')),
          ]),
          EditorView.domEventHandlers({
            mousedown(event) {
              const title = (event.target as HTMLElement).closest<HTMLElement>('[data-note]')?.dataset.note
              const link = (event.target as HTMLElement).closest<HTMLElement>('[data-link]')?.dataset.link
              if (link && (event.ctrlKey || event.metaKey) && /^https?:\/\//i.test(link)) {
                event.preventDefault()
                window.open(link, '_blank', 'noopener,noreferrer')
                return true
              }
              if (title && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                callbacks.current.onWiki(title)
                return true
              }
              return false
            },
            paste(event, editor) {
              const data = event.clipboardData
              const { state } = editor
              const file = data?.files[0]
              if (file && isImage(file) && !state.readOnly) {
                callbacks.current.onImage(file, true)
                return true
              }
              if (data && !state.readOnly && !state.selection.ranges.some(range => fenceAt(state, range.from))) {
                const plain = data.getData('text/plain')
                const markdown = clipboardMarkdown(data) || (/!\[.*?\]\(https?:\/\/[^/]+\.q(?:pic|logo)\.cn\//i.test(plain) ? plain : '')
                if (markdown) {
                  const text = state.toText(markdown)
                  const replacement = state.replaceSelection(text)
                  editor.dispatch({
                    ...replacement,
                    userEvent: 'input.paste',
                    scrollIntoView: true,
                  })
                  void pasted.save(editor, text.toString(), editor.state.selection.ranges.map(range => range.head - text.length))
                  return true
                }
              }
              return false
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) pasted.map(update.changes)
            if (update.selectionSet || update.focusChanged || update.docChanged) {
              cancelAnimationFrame(frame)
              frame = requestAnimationFrame(() => {
                const selection = view.state.selection.main
                const line = view.state.doc.lineAt(selection.head)
                callbacks.current.onPosition(line.number, selection.head - line.from + 1)
                const rect = view.hasFocus && !selection.empty && !inBlockSource(view.state, selection.from)
                  ? view.coordsAtPos(selection.from) : null
                callbacks.current.onSelection(rect ? {
                  x: rect.left,
                  y: rect.top,
                  multiline: selection.to > view.state.doc.lineAt(selection.from).to,
                } : null)
              })
            }
            if (update.docChanged && !update.transactions.some(tr => tr.annotation(Transaction.remote))) {
              callbacks.current.onChange(update.state.doc.toString())
            }
          }),
        ],
      }),
    })
    const clearSelectionMenu = () => callbacks.current.onSelection(null)
    const scrollContainer = view.dom.closest('.manuscript')!
    scrollContainer.addEventListener('scroll', clearSelectionMenu, { passive: true })
    const dismissSearch = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.context-menu')) return
      const panel = view.dom.querySelector('.cm-search')
      if (panel && event.target instanceof Node && !view.dom.contains(event.target)) closeSearchPanel(view)
    }
    const closeFind = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && view.dom.querySelector('.cm-search'))
        closeSearchPanel(view)
    }
    window.addEventListener('keydown', closeFind)
    document.addEventListener('pointerdown', dismissSearch, true)
    switchMode.current = (next) => {
      const scroll = view.scrollSnapshot()
      view.dispatch({ effects: [mode.reconfigure(next ? lineNumbers() : live), scroll] })
      view.requestMeasure()
      if (!matchMedia('(pointer:coarse)').matches) view.focus()
    }
    handle.current = {
      applySyncedBody(body) {
        // Upload can replace local image URLs or normalize trailing whitespace.
        // Keep the unchanged text and viewport in the live editor.
        const before = view.state.doc.toString()
        const after = body.replace(/\r\n?/g, '\n')
        if (before === after) return
        let from = 0
        const limit = Math.min(before.length, after.length)
        while (from < limit && before[from] === after[from]) from++
        let suffix = 0
        while (suffix < limit - from && before[before.length - suffix - 1] === after[after.length - suffix - 1]) {
          suffix++
        }
        view.dispatch({
          changes: { from, to: before.length - suffix, insert: after.slice(from, after.length - suffix) },
          effects: view.scrollSnapshot(),
          annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
        })
      },
      selectWordAt(x, y, caretOnly) {
        const pos = view.posAtCoords({ x, y })
        if (pos == null) return
        const { from, to } = view.state.selection.main
        if (from !== to && pos >= from && pos <= to) return
        const word = caretOnly ? null : view.state.wordAt(pos)
        view.dispatch({ selection: { anchor: word?.from ?? pos, head: word?.to ?? pos } })
      },
      get selectedText() {
        const { from, to } = view.state.selection.main
        return view.state.sliceDoc(from, to)
      },
      selectAll() {
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
        view.focus()
      },
      insertText(text) {
        view.dispatch(view.state.replaceSelection(text))
        view.focus()
      },
      get selectionStart() {
        return view.state.selection.main.from
      },
      get selectionEnd() {
        return view.state.selection.main.to
      },
      replace(text, start, end) {
        const old = view.state.doc.toString()
        let a = 0,
          b = 0
        while (a < Math.min(old.length, text.length) && old[a] === text[a]) a++
        while (
          b < Math.min(old.length, text.length) - a &&
          old[old.length - 1 - b] === text[text.length - 1 - b]
        )
          b++
        view.dispatch({
          changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) },
          selection: { anchor: start, head: end },
          scrollIntoView: true,
        })
        view.focus()
      },
      command(action) {
        if (action === 'search') openSearchPanel(view)
        else {
          ;(action === 'undo' ? undo : redo)(view)
          view.focus()
        }
      },
      visibleLine() {
        const top = scrollContainer.getBoundingClientRect().top + 58
        const block = view.lineBlockAtHeight(Math.max(0, top - view.documentTop))
        return view.state.doc.lineAt(block.from).number
      },
      jump(line) {
        const anchor = sectionAnchor(view, view.state.doc.line(Math.min(line, view.state.doc.lines)).from)
        view.dispatch({
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 20 }),
        })
        if (line === 1 || !matchMedia('(pointer:coarse)').matches) view.focus()
      },
    }
    return () => {
      scrollContainer.removeEventListener('scroll', clearSelectionMenu)
      document.removeEventListener('pointerdown', dismissSearch, true)
      window.removeEventListener('keydown', closeFind)
      cancelAnimationFrame(frame)
      switchMode.current = null
      pasted.destroy()
      view.destroy()
      handle.current = null
    }
  }, [handle])
  return <div className={source ? 'writer raw' : 'writer'} ref={root} />
}
