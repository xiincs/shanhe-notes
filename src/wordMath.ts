// Word's HTML clipboard embeds Office Math inside conditional comments.
const symbols: Record<string, string> = {
  '≥': 'geq', '≤': 'leq', '→': 'rightarrow', '∈': 'in', 'Θ': 'Theta', 'Ω': 'Omega',
  '⋅': 'cdot', '⟹': 'Longrightarrow', '□': 'square', '∑': 'sum', '∏': 'prod', '∫': 'int',
}

function literal(text: string) {
  return text.trim().replace(/[{}$%#&_]/g, '\\$&')
    .replace(/[≥≤→∈ΘΩ⋅⟹□∑∏∫]/g, c => '\\' + symbols[c] + ' ')
    .replace(/[\u3400-\u9fff]+/g, '\\text{$&}')
}

function convert(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return literal(node.textContent ?? '')
  if (!(node instanceof Element)) return ''
  const tag = node.localName
  if (tag.endsWith('pr')) return ''
  const children = () => Array.from(node.childNodes, convert).join('')
  const part = (name: string) => {
    const child = Array.from(node.children).find(el => el.localName === 'm:' + name)
    return child ? convert(child) : ''
  }
  const attr = (name: string) => node.querySelector(':scope > m\\:' + tag.slice(2) + 'pr > m\\:' + name)?.getAttribute('m:val')
  const entries = (name: string) => Array.from(node.children).filter(el => el.localName === 'm:' + name).map(convert)
  switch (tag) {
    case 'm:r': {
      const value = children()
      // Word can group operators and punctuation with a styled letter in one run.
      const script = attr('scr')
      if (script === 'script' && value === 'l') return '\\ell '
      if (script === 'fraktur' && value === 'R') return '\\Re '
      if (script === 'fraktur' && value === 'I') return '\\Im '
      const font = script === 'double-struck' ? 'mathbb' : script === 'script' ? 'mathcal' :
        script === 'fraktur' ? 'mathfrak' : ''
      if (font) return value.replace(/\\[a-zA-Z]+|[a-zA-Z]+/g, word =>
        word.startsWith('\\') ? word : '\\' + font + '{' + word + '}')
      if (value === 'mod') return '\\operatorname{mod}'
      if (/^(max|min|log|ln|sin|cos|tan|lim|exp|det|Re|Im)$/.test(value)) return '\\' + value + ' '
      if (value === '\u2061') return ''
      return value
    }
    case 'm:d': {
      const left = attr('begchr') ?? '('
      const right = attr('endchr') ?? ')'
      const delim = (s: string) => s === '∣' ? '|' : s === '⟨' ? '\\langle ' : s === '⟩' ? '\\rangle ' : literal(s) || '.'
      return '\\left' + delim(left) + entries('e').join(literal(attr('sepchr') ?? '|')) + '\\right' + delim(right)
    }
    case 'm:ssub': case 'm:ssup': case 'm:ssubsup': case 'm:nary': {
      const op = tag === 'm:nary'
      const sub = part('sub'), sup = part('sup')
      const operators: Record<string, string> = { '∫': 'int', '∬': 'iint', '∭': 'iiint', '∮': 'oint' }
      const chr = attr('chr') ?? '∫'
      const operator = operators[chr] ? '\\' + operators[chr] + ' ' : literal(chr)
      return (op ? operator : '{' + part('e') + '}') +
        (sub ? '_{' + sub + '}' : '') + (sup ? '^{' + sup + '}' : '') + (op ? part('e') : '')
    }
    case 'm:m': return '\\begin{matrix}' + entries('mr').join(' \\\\ ') + '\\end{matrix}'
    case 'm:mr': return entries('e').join(' & ')
    case 'm:eqarr': return '\\begin{aligned}' + entries('e').map(row => row.replaceAll('\\&', '&')).join(' \\\\ ') + '\\end{aligned}'
    case 'm:limlow': return part('e') + '_{' + part('lim') + '}'
    case 'm:lim': return children()
    case 'm:phant': return '\\phantom{' + part('e') + '}'
    case 'm:acc': case 'm:groupchr': {
      const accents: Record<string, string> = { '‾': 'overline', '\u0302': 'hat', '\u20d7': 'vec', '\u0303': 'tilde', '\u0307': 'dot', '\u0308': 'ddot' }
      const accent = accents[attr('chr') ?? '\u0302']
      if (!accent) throw new Error('Unsupported Office Math accent')
      return '\\' + accent + '{' + part('e') + '}'
    }
    case 'm:f': return (attr('type') === 'noBar' ? '\\genfrac{}{}{0pt}{}' : '\\frac') + '{' + part('num') + '}{' + part('den') + '}'
    case 'm:rad': return '\\sqrt' + (part('deg') ? '[' + part('deg') + ']' : '') + '{' + part('e') + '}'
    case 'm:omath': case 'm:e': case 'm:sub': case 'm:sup': case 'm:func': case 'm:fname':
    case 'm:num': case 'm:den': case 'm:deg': case 'm:t': return children()
    default:
      if (tag.startsWith('m:')) throw new Error('Unsupported Office Math element')
      return children()
  }
}

export function preserveWordMath(root: DocumentFragment, marker: (tex: string, display: boolean) => Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT)
  const equations: Comment[] = []
  while (walker.nextNode()) {
    const comment = walker.currentNode as Comment
    if (/^\[if gte msEquation \d+\]>/i.test(comment.data)) equations.push(comment)
  }
  let found = false
  for (const comment of equations) {
    const template = document.createElement('template')
    // HTML parsers otherwise treat self-closing Office property tags as open.
    template.innerHTML = comment.data.replace(/<m:(\w+)([^>]*)\/>/gi, '<m:$1$2></m:$1>')
    const math = template.content.querySelectorAll('m\\:omath')
    if (!math.length) continue
    let tex: string[]
    try {
      tex = Array.from(math, el => convert(el).trim())
    } catch {
      continue // Keep Word's fallback image for unsupported structures.
    }
    if (tex.some(value => !value)) continue
    const start = comment.nextSibling
    if (start instanceof Comment && start.data === '[if !msEquation]') {
      const fallback: ChildNode[] = [start]
      for (let next = start.nextSibling; next; next = next.nextSibling) {
        fallback.push(next)
        if (next instanceof Comment && next.data === '[endif]') {
          fallback.forEach(item => item.remove())
          break
        }
        if (!(next instanceof HTMLBRElement || next instanceof Element && next.querySelector('img') ||
              next.nodeType === Node.TEXT_NODE && !next.textContent?.trim())) break
      }
    }
    comment.replaceWith(...tex.map((value, i) => marker(value, !!math[i].closest('m\\:omathpara'))))
    found = true
  }
  return found
}
