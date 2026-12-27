// Only paired, attribute-free underline tags and double equals are formatting.
export const highlightMarker = /(?<![\\=])==(?!=)/g
export const inlineMarker = new RegExp(highlightMarker.source + '|</?u>', 'g')

const blockPrefix = /^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(?:#{1,6}\s+)?/

// Keep list and heading markers outside the inline formatting on every line.
export function formatSelection(body: string, start: number, end: number, open: string, close: string) {
  // A visual selection can exclude hidden delimiters at either boundary.
  const stars = open === '*' || open === '**'
  const left = stars ? body.slice(0, start).match(/\*+$/)?.[0] : open
  const right = stars ? body.slice(end).match(/^\*+/)?.[0] : close
  const first = body.slice(start, body.indexOf('\n', start)).trimEnd()
  if (left && body.endsWith(left, start) && first.endsWith(stars ? left : close))
    start -= left.length
  const last = body.slice(body.lastIndexOf('\n', end - 1) + 1, end).replace(blockPrefix, '')
  if (right && body.startsWith(right, end) && last.startsWith(stars ? right : open))
    end += right.length
  const lines = body.slice(start, end).split('\n').map((line, i) => {
    const atStart = i > 0 || start === 0 || body[start - 1] === '\n'
    if (atStart && /^\s*(?:>\s*)*([*_-])(?:\s*\1){2,}\s*$/.test(line))
      return { prefix: line, text: '', tail: '', wrapped: false }
    const lead = atStart ? blockPrefix.exec(line)?.[0] : ''
    const prefix = lead || line.slice(0, line.length - line.trimStart().length)
    const text = line.slice(prefix.length).trimEnd()
    const tail = line.slice(prefix.length + text.length)
    let wrapped = text.length > open.length + close.length && text.startsWith(open) && text.endsWith(close)
    if (wrapped && open === '*') {
      // **bold** has no italic layer, ***both*** does.
      wrapped = /^\*+/.exec(text)![0].length % 2 === 1 && /\*+$/.exec(text)![0].length % 2 === 1
    }
    return { prefix, text, tail, wrapped }
  })
  const remove = lines.every(line => !line.text || line.wrapped)
  const result = lines.map(({ prefix, text, tail, wrapped }) => {
    if (!text || wrapped !== remove) return prefix + text + tail
    return prefix + (remove ? text.slice(open.length, -close.length) : open + text + close) + tail
  }).join('\n')
  return { body: body.slice(0, start) + result + body.slice(end), start, end: start + result.length }
}

export function inlinePairs(tokens: { at: number; token: string }[]) {
  const stack: typeof tokens = []
  const pairs: { from: number; to: number; tag: 'u' | 'mark' }[] = []
  for (const item of tokens) {
    const open = stack.at(-1)
    const underline = item.token === '</u>'
    if (open && (underline ? open.token === '<u>' : item.token === '==' && open.token === '==')) {
      stack.pop()
      pairs.push({ from: open.at, to: item.at, tag: underline ? 'u' : 'mark' })
    } else if (!underline) stack.push(item)
  }
  return pairs
}
