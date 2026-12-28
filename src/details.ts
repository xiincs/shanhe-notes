// Only recognize block-level disclosures. Leave unmatched tags, indented code
// and fenced examples alone. Keep the original offsets for the live editor.
export const detailsStart = /^ {0,3}<details(?:[ \t]+open(?:[ \t]*=[ \t]*(?:"(?:open)?"|'(?:open)?'|open))?)?[ \t]*>/i

type Section = { from: number; headerEnd: number; end: number; to: number }

export function detailsSections(text: string) {
  const sections: Section[] = []
  if (!/<details\b/i.test(text)) return sections
  const stack: { from: number; headerEnd: number }[] = []
  let fence = ''
  const markers = /^ {0,3}(?:(`{3,}|~{3,})(.*)|<details\b[^\n>]*>)|<\/details[ \t]*>[ \t]*(?=\r?$)/gim
  for (const match of text.matchAll(markers)) {
    if (match[1]) {
      if (!fence) fence = match[1]
      else if (match[1].startsWith(fence) && !match[2].trim()) fence = ''
      continue
    }
    if (fence) continue
    const to = match.index + match[0].length
    if (detailsStart.test(match[0])) stack.push({ from: match.index, headerEnd: to })
    else if (match[0].startsWith('</') && stack.length) {
      const start = stack.pop()!
      sections.push({ ...start, end: match.index, to })
    }
  }
  return sections.sort((a, b) => a.from - b.from)
}

// Separate just the paired HTML boundaries from Markdown. Otherwise CommonMark
// treats all text up to a blank line after a tag as a single raw HTML node.
export function separateDetails(text: string) {
  const sections = detailsSections(text)
  if (!sections.length) return text
  const edits = []
  for (const { from, headerEnd, end, to } of sections) {
    const summary = /^\s*<summary[ \t]*>([^\n]*?)<\/summary[ \t]*>/i.exec(text.slice(headerEnd, end))
    const open = /\sopen\b/i.test(text.slice(from, headerEnd)) ? ' open' : ''
    const label = summary?.[1].trim() || '详情'
    edits.push({ from, to: headerEnd + (summary?.[0].length ?? 0), value: '\n\n<details' + open + '>\n<summary>' + label + '</summary>\n\n' })
    edits.push({ from: end, to, value: '\n\n</details>\n\n' })
  }
  let pos = 0
  const parts = []
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    parts.push(text.slice(pos, edit.from), edit.value)
    pos = edit.to
  }
  return parts.join('') + text.slice(pos)
}

export function revealSection(target: Element) {
  for (let p = target.parentElement; p; p = p.parentElement) {
    if (p instanceof HTMLDetailsElement) p.open = true
  }
  target.scrollIntoView({ block: 'start' })
}
