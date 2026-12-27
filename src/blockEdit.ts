export function formatLines(body: string, start: number, end: number, prefix: string) {
  const from = body.slice(0, start).lastIndexOf('\n') + 1
  const last = end > start && body[end - 1] === '\n' ? end - 1 : end
  const newline = body.indexOf('\n', last)
  const to = newline < 0 ? body.length : newline
  const lines = body.slice(from, to).split('\n')
  const quote = prefix === '> '
  const heading = prefix.startsWith('#')
  const marker = quote ? /^> ?/ : heading ? /^#{1,6}[ \t]+/ : /^(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/
  const parts = lines.map((line) => {
    const indent = line.match(/^[ \t]*/)?.[0] || ''
    const text = line.slice(indent.length)
    const old = text.match(marker)?.[0] || ''
    const task = /\[[ xX]\]/.test(old)
    const same = quote ? !!old : heading ? old.trim() === prefix.trim() :
      prefix === '- [ ] ' ? task : !task && (prefix === '1. ' ? /^\d/.test(old) : /^[-+*]/.test(old))
    return { indent, text, old, same }
  })
  const remove = parts.every(p => !p.text || p.same) && parts.some(p => p.same)
  let number = 0
  const result = parts.map(({ indent, text, old, same }) => {
    if (!text && lines.length > 1) return indent
    const next = remove ? '' : prefix === '1. ' ? `${++number}. ` : same ? old : prefix
    return indent + next + text.slice(old.length)
  })
  const joined = result.join('\n')
  const cursor = start === end ? Math.max(from, start + joined.length - (to - from)) : from
  return { body: body.slice(0, from) + joined + body.slice(to), start: cursor, end: start === end ? cursor : from + joined.length }
}

export function fencedBlock(selected: string, code: boolean, language: string) {
  const content = selected || (code ? '代码' : 'x^2 + y^2 = z^2')
  const fence = code ? '`'.repeat(Math.max(3, ...(content.match(/`+/g) || []).map(run => run.length + 1))) : '$$'
  const lead = fence + language + '\n'
  return { text: lead + content + (content.endsWith('\n') ? '' : '\n') + fence, offset: lead.length, length: content.length }
}
