import { isWechatImage } from './wechatImage'
import { MathMLToLaTeX } from 'mathml-to-latex'
import { preserveWordMath } from './wordMath'
import Turndown from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

const markdown = new Turndown({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
})
markdown.use(gfm)
// The heading prefix already prevents an ordered list. Keep ordinary
// paragraphs escaped so pasting "1. text" there doesn't create a list.
markdown.addRule('numberedHeading', {
  filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  replacement(content, node) {
    const title = content.replace(/^((?:\*\*)?\d+)\\\.(?=\s)/, '$1.')
    return '\n\n' + '#'.repeat(Number(node.nodeName[1])) + ' ' + title + '\n\n'
  },
})
markdown.addRule('summary', {
  filter: 'summary',
  replacement: title => '<summary>' + title.trim() + '</summary>\n\n',
})
markdown.addRule('details', {
  filter: 'details',
  replacement: (body, node) => '\n\n<details' + (node.hasAttribute('open') ? ' open' : '') +
    '>\n' + body.trim() + '\n\n</details>\n\n',
})
markdown.addRule('codeBlock', {
  filter: 'pre',
  replacement(_, node) {
    const code = node.querySelector('code') ?? node
    const language = /(?:^|\s)(?:language-|lang-)([\w+#.-]+)/.exec(code.className || node.className)?.[1] ?? ''
    const body = (code.textContent ?? '').replace(/\n$/, '')
    const fence = '`'.repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g), match => match[0].length + 1)))
    return '\n\n' + fence + language + '\n' + body + '\n' + fence + '\n\n'
  },
})

// Emit TeX after Turndown's whitespace normalization and Markdown escaping.
markdown.addRule('formula', {
  filter: node => node.hasAttribute('data-notes-tex'),
  replacement(_, node) {
    const tex = node.getAttribute('data-notes-tex')
    return node.nodeName === 'DIV' ? '\n\n$$\n' + tex + '\n$$\n\n' : '$' + tex + '$'
  },
})

function mathMLSource(math: Element) {
  const copy = math.cloneNode(true) as Element
  // KaTeX pairs named functions with the invisible ApplyFunction operator.
  for (const name of copy.querySelectorAll('mi')) {
    const apply = name.nextElementSibling
    if (apply?.textContent !== '\u2061' || !/^(lim|log|ln|sin|cos|tan|min|max|exp)$/.test(name.textContent ?? '')) continue
    name.textContent = '\\' + name.textContent
    apply.remove()
    const row = name.parentElement
    if (row?.localName === 'mrow' && row.childElementCount === 1) row.replaceWith(name)
  }
  // KaTeX MathML uses mover for accents. The converter can emit an
  // argument-less \overline inside \overset, which is invalid TeX.
  let tex = MathMLToLaTeX.convert(new XMLSerializer().serializeToString(copy))
  if (copy.querySelector('mover[accent="true"]')) {
    tex = tex.replaceAll('\\overset{ˉ}', '\\bar')
      .replaceAll('\\overset{\\overline}', '\\overline')
      .replaceAll('\\overset{⃗}', '\\vec')
      .replaceAll('\\overset{\\sim}', '\\tilde')
      .replaceAll('\\overset{\\cdot}', '\\dot')
      .replaceAll('\\overset{\\cdot\\cdot}', '\\ddot')
  }
  // Spaced apostrophes would start separate superscripts in KaTeX.
  return tex.replace(/\^\{((?:'\s*)+)\}/g, (_, primes: string) =>
    '^{' + primes.replace(/'\s*/g, '\\prime ').trim() + '}').trim()
}

function formulaMarker(tex: string, display: boolean) {
  const marker = document.createElement(display ? 'div' : 'span')
  marker.setAttribute('data-notes-tex', tex)
  marker.textContent = 'math'
  return marker
}

// Kimi can copy only KaTeX's visual layer. Limit reconstruction to simple
// expressions: arbitrary stacked layouts cannot be read in DOM order.
function visualKatex(node: Element) {
  const visual = node.querySelector('.katex-html')?.cloneNode(true) as Element | undefined
  if (!visual || visual.querySelector('.mfrac,.sqrt,.mover,.munder,.mtable,svg,img')) return
  for (const label of visual.querySelectorAll('.text')) {
    const value = label.textContent ?? ''
    if (/[\\{}$%#&_]/.test(value)) return
    label.replaceWith('\\text{' + value + '}')
  }
  for (const op of visual.querySelectorAll('.mop')) {
    const name = op.textContent?.trim()
    if (!name || !/^(log|ln|sin|cos|tan|max|min|exp)$/.test(name)) return
    op.replaceWith('\\' + name + ' ')
  }
  for (const script of visual.querySelectorAll('.msupsub')) {
    const stack = script.querySelector(':scope > .vlist-t')
    const row = stack?.querySelector('.vlist')
    if (!row || row.childElementCount !== 1 || script.querySelector('.msupsub')) return
    // KaTeX adds a second baseline row when the stack extends below the base.
    script.replaceWith((stack?.classList.contains('vlist-t2') ? '_{' : '^{') + row.textContent + '}')
  }
  if (visual.querySelector('.vlist')) return
  return visual.textContent?.trim()
    .replaceAll('Θ', '\\Theta ').replaceAll('Ω', '\\Omega ')
    .replaceAll('≥', '\\geq ').replaceAll('≤', '\\leq ').replaceAll('⇒', '\\Rightarrow ')
    .replace(/ +(?=[^a-zA-Z]|$)/g, '')
}

function preserveFormulas(root: DocumentFragment) {
  let found = preserveWordMath(root, formulaMarker)
  const selector = '.katex-display,.katex,mjx-container,math,[data-math-source],[data-latex],[data-tex],script[type^="math/tex"]'
  for (const node of root.querySelectorAll(selector)) {
    // A single rendered formula can contain both MathML and a visual copy.
    if (!root.contains(node) || node.closest('pre,code')) continue
    const math = node.matches('math') ? node : node.querySelector('math')
    const script = node.matches('script') ? node : node.querySelector('script[type^="math/tex"]')
    let tex = node.getAttribute('data-math-source')?.trim() ||
      node.getAttribute('data-latex')?.trim() || node.getAttribute('data-tex')?.trim() ||
      node.querySelector('annotation[encoding="application/x-tex" i]')?.textContent?.trim() ||
      math?.getAttribute('alttext')?.trim() || script?.textContent?.trim()
    if (!tex && math) {
      try {
        tex = mathMLSource(math)
      } catch {
        // Keep the original HTML when the clipboard contains incomplete MathML.
        continue
      }
    }
    if (!tex && !math && node.matches('.katex-display,.katex')) tex = visualKatex(node)
    if (!tex) continue
    const display = node.matches('.katex-display,[data-math-display="true"],[display="true"],[display="block"]') ||
      math?.getAttribute('display') === 'block' || script?.getAttribute('type')?.includes('mode=display')
    node.replaceWith(formulaMarker(tex, !!display))
    found = true
  }
  // Qwen sometimes exposes only flattened text. Prefer structured math above
  // and leave ambiguous indices and exponents exactly as copied.
  for (const node of root.querySelectorAll('.qwen-markdown-latex')) {
    const tex = node.textContent?.trim()
    if (!tex || node.childElementCount || node.closest('pre,code') || tex.includes('$')) continue
    node.replaceWith(formulaMarker(tex, false))
    found = true
  }
  // Doubao puts delimited TeX directly in HTML text nodes, including list items.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (text.data.includes('\\') && !text.parentElement?.closest('pre,code,script,style,textarea,kbd,samp'))
      texts.push(text)
  }
  for (const text of texts) {
    const parts: (string | Element)[] = []
    let start = 0
    for (const match of text.data.matchAll(/(?<!\\)\\\((.*?)(?<!\\)\\\)|(?<!\\)\\\[(.*?)(?<!\\)\\\]/gs)) {
      const tex = (match[1] ?? match[2]).trim()
      if (!tex) continue
      parts.push(text.data.slice(start, match.index), formulaMarker(tex, match[2] !== undefined))
      start = match.index + match[0].length
    }
    if (parts.length) {
      text.replaceWith(...parts, text.data.slice(start))
      found = true
    }
  }
  return found
}

export function clipboardMarkdown(data: DataTransfer) {
  const source = data.getData('text/markdown')
  if (source) return source
  const html = data.getData('text/html')
  if (!html) return ''
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  if (root.querySelector('.cm-content,.cm-line')) return ''
  const hasMath = preserveFormulas(root)
  for (const image of root.querySelectorAll('img')) {
    const source = image.dataset.src?.trim() ?? ''
    if (isWechatImage(source)) image.setAttribute('src', source)
    if (image.alt.trim() === 'Image' && isWechatImage(image.getAttribute('src')?.trim() ?? '')) {
      image.alt = ''
    }
  }
  root.querySelectorAll('script,style,button,[hidden]').forEach(node => node.remove())
  if (!root.querySelector('details,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,code,table,strong,b,em,i,del,s,a[href],img,hr') && !hasMath) return ''
  return markdown.turndown(root)
}
