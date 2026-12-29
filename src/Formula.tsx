import { memo } from 'react'
import katex from 'katex'

// Only KaTeX-generated output goes into the DOM. Skip the Markdown -> HTML
// -> syntax tree round-trip for every equation, including in reading mode.
const cache = new Map<string, string>()
function Formula({ text, display = false }: { text: string; display?: boolean }) {
  const Tag = display ? 'div' : 'span'
  const key = (display ? 'b' : 'i') + text
  let html = cache.get(key)
  if (!html) {
    try {
      html = katex.renderToString(text.trim(), {
        displayMode: display, throwOnError: false, strict: 'ignore', trust: false,
        macros: { '\\hdots': '\\ldots' },
      })
    } catch {
      return <Tag className="katex-error">{text}</Tag>
    }
    if (html.length < 32000 && key.length < 4096) {
      if (cache.size >= 128) cache.delete(cache.keys().next().value!)
      cache.set(key, html)
    }
  }
  return <Tag dangerouslySetInnerHTML={{ __html: html }} />
}

export default memo(Formula)
