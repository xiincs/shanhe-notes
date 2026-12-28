import Turndown from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

const markdown = new Turndown({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
})
markdown.use(gfm)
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

export function clipboardMarkdown(data: DataTransfer) {
  const source = data.getData('text/markdown')
  if (source) return source
  const html = data.getData('text/html')
  if (!html) return ''
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  if (root.querySelector('.cm-content,.cm-line')) return ''
  root.querySelectorAll('script,style,button,[hidden]').forEach(node => node.remove())
  for (const math of root.querySelectorAll('.katex-display,.katex')) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if (tex) math.replaceWith(math.matches('.katex-display') ? '\n\n$$\n' + tex + '\n$$\n\n' : '$' + tex + '$')
  }
  if (!root.querySelector('details,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,code,table,strong,b,em,i,del,s,a[href],img,hr') && !html.includes('katex')) return ''
  return markdown.turndown(root)
}
