import {
  SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery,
  replaceAll, replaceNext, search, selectMatches, setSearchQuery,
} from '@codemirror/search'
import { EditorView, runScopeHandlers, type Panel } from '@codemirror/view'
import './noteSearch.css'

export const noteSearch = search({
  createPanel: createFindPanel,
  scrollToMatch: range => EditorView.scrollIntoView(range, { y: 'center' }),
})

function createFindPanel(view: EditorView): Panel {
  const dom = document.createElement('div')
  dom.className = 'cm-search note-find'
  dom.setAttribute('role', 'search')
  dom.setAttribute('aria-label', '在笔记中查找')
  dom.innerHTML = `
    <div class="find-row">
      <div class="find-field">
        <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input main-field name="search" aria-label="查找" placeholder="在笔记中查找" autocomplete="off" spellcheck="false">
        <output aria-live="polite"></output>
      </div>
      <div class="find-options">
        <button name="caseSensitive" aria-pressed="false" aria-label="区分大小写" title="区分大小写">Aa</button>
        <button name="wholeWord" aria-pressed="false" title="全词匹配">全词</button>
        <button name="regexp" aria-pressed="false" aria-label="正则表达式" title="正则表达式">.*</button>
      </div>
      <button name="prev" aria-label="上一个" title="上一个 (Shift + Enter)">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 15 7-7 7 7"/></svg>
      </button>
      <button name="next" aria-label="下一个" title="下一个 (Enter)">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 9 7 7 7-7"/></svg>
      </button>
      <button name="select" title="选中所有匹配项">全选</button>
      <button name="expand" aria-expanded="false">替换
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <button name="dismiss" aria-label="关闭查找" title="关闭 (Esc)">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
    </div>
    <div class="find-row" hidden>
      <div class="find-field">
        <input name="replace" aria-label="替换为" placeholder="替换为（留空则删除）" autocomplete="off" spellcheck="false">
      </div>
      <button name="replaceOne" title="替换当前匹配项 (Enter)">替换当前</button>
      <button name="replaceAll">全部替换</button>
    </div>`

  const field = dom.querySelector<HTMLInputElement>('[main-field]')!
  const replacement = dom.querySelector<HTMLInputElement>('[name=replace]')!
  const row = replacement.closest<HTMLElement>('.find-row')!
  const status = dom.querySelector('output')!
  const button = (name: string) => dom.querySelector<HTMLButtonElement>(`button[name="${name}"]`)!
  const options = ['caseSensitive', 'wholeWord', 'regexp'] as const
  const pressed = (name: string) => button(name).ariaPressed === 'true'
  const expand = button('expand')
  const select = button('select')
  const one = button('replaceOne')
  const all = button('replaceAll')
  const prev = button('prev')
  const next = button('next')
  const matches: { from: number; to: number }[] = []

  function refresh(rescan: boolean) {
    const query = getSearchQuery(view.state)
    if (rescan) {
      matches.length = 0
      if (query.valid) {
        const cursor = query.getCursor(view.state)
        for (let item = cursor.next(); !item.done; item = cursor.next()) {
          const { from, to } = item.value
          matches.push({ from, to })
        }
      }
    }
    const { from, to } = view.state.selection.main
    const index = matches.findIndex(m => m.from === from && m.to === to)
    const count = matches.length
    const invalid = !!query.search && !query.valid
    field.setAttribute('aria-invalid', String(invalid))
    status.textContent = !query.search ? '' : invalid ? '正则有误' : !count ? '无匹配'
      : index < 0 ? `共 ${count} 处` : `${index + 1} / ${count}`
    prev.disabled = next.disabled = all.disabled = !count
    one.disabled = index < 0
    // CodeMirror limits selectMatches to 1000 ranges.
    select.disabled = !count || count > 1000
    select.title = count > 1000 ? '最多可选中 1000 处' : '选中所有匹配项'
  }

  function commit(move: boolean) {
    const query = new SearchQuery({
      search: field.value, replace: replacement.value,
      caseSensitive: pressed('caseSensitive'), wholeWord: pressed('wholeWord'), regexp: pressed('regexp'),
    })
    view.dispatch({ effects: setSearchQuery.of(query) })
    if (move && matches.length && (one.disabled || view.state.selection.ranges.length > 1)) {
      const match = matches.find(m => m.from >= view.state.selection.main.from) ?? matches[0]
      view.dispatch({
        selection: { anchor: match.from, head: match.to },
        effects: EditorView.scrollIntoView(match.from, { y: 'center' }),
        userEvent: 'select.search',
      })
    }
  }

  function syncFields() {
    const query = getSearchQuery(view.state)
    if (field.value !== query.search) field.value = query.search
    if (replacement.value !== query.replace) replacement.value = query.replace
    for (const name of options) button(name).ariaPressed = String(query[name])
  }

  for (const name of options) {
    button(name).onclick = () => {
      button(name).ariaPressed = String(!pressed(name))
      commit(true)
      field.focus()
    }
  }
  field.oninput = event => { if (!(event as InputEvent).isComposing) commit(true) }
  field.addEventListener('compositionend', () => commit(true))
  replacement.oninput = () => commit(false)
  prev.onclick = () => findPrevious(view)
  next.onclick = () => findNext(view)
  select.onclick = () => { if (selectMatches(view)) view.focus() }
  expand.onclick = () => {
    row.hidden = !row.hidden
    expand.ariaExpanded = String(!row.hidden)
    if (row.hidden || !field.value) field.focus()
    else replacement.focus()
  }
  one.onclick = () => { replaceNext(view); replacement.focus() }
  all.onclick = () => { replaceAll(view); field.focus() }
  button('dismiss').onclick = () => closeSearchPanel(view)
  dom.onkeydown = event => {
    if (event.isComposing) return
    if (runScopeHandlers(view, event, 'search-panel')) event.preventDefault()
    else if (event.key === 'Enter' && (event.target === field || event.target === replacement)) {
      event.preventDefault()
      if (event.target === replacement) one.click()
      else (event.shiftKey ? prev : next).click()
    }
  }

  return {
    dom,
    mount() {
      syncFields()
      refresh(true)
      field.focus({ preventScroll: true })
      field.select()
    },
    update(update) {
      const before = getSearchQuery(update.startState)
      const after = getSearchQuery(update.state)
      const changed = before !== after
      if (changed) syncFields()
      if (changed || update.docChanged || update.selectionSet)
        refresh(update.docChanged || before.search !== after.search || options.some(key => before[key] !== after[key]))
    },
  }
}
