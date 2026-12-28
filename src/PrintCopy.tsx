import { useEffect, useRef } from 'react'
import Markdown from './Markdown'
import { chooseFile, saveFile } from './transfer'
import './print.css'

export type PrintJob = {
  title: string
  name: string
  body: string
  target?: ReturnType<typeof chooseFile>
}

// Work only on the export copy. The editor/reader may contain another copy
// of the same heading IDs, so give PDF destinations a separate namespace.
function linkContents(copy: HTMLElement, title: string) {
  const headings = [...copy.querySelectorAll<HTMLElement>('.notes-markdown :is(h1,h2,h3,h4,h5,h6)[id]')]
  const aliases = new Map<string, string>()
  const prefix = 'notes-heading-'
  for (const [i, element] of [...copy.querySelectorAll<HTMLElement>('[id]')].entries()) {
    if (element.closest('svg')) continue
    const id = 'pdf-target-' + i
    aliases.set(element.id, id)
    if (element.id.startsWith(prefix)) aliases.set(element.id.slice(prefix.length), id)
    element.id = id
  }
  copy.querySelectorAll('.md-anchor, .md-code-bar button').forEach(el => el.remove())
  for (const a of copy.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
    let raw = a.getAttribute('href')!.slice(1)
    try { raw = decodeURIComponent(raw) } catch { continue }
    const id = aliases.get(raw)
    if (id) a.href = '#' + id
    else a.removeAttribute('href')
  }
  if (!headings.length) return
  const nav = document.createElement('nav')
  nav.className = 'pdf-toc'
  nav.id = 'pdf-contents'
  const caption = document.createElement('strong')
  caption.textContent = title
  nav.append(caption)
  const label = document.createElement('div')
  label.textContent = '目录'
  nav.append(label)
  const depth = Math.min(...headings.map(h => Number(h.tagName[1])))
  for (const h of headings) {
    const clone = h.cloneNode(true) as HTMLElement
    clone.querySelectorAll('.katex-mathml').forEach(el => el.remove())
    const link = document.createElement('a')
    link.href = '#' + h.id
    link.dataset.level = h.tagName[1]
    link.style.paddingLeft = (Number(link.dataset.level) - depth) * 1.1 + 'em'
    link.textContent = clone.textContent?.trim() || '未命名章节'
    nav.append(link)
    const back = document.createElement('a')
    back.href = '#pdf-contents'
    back.className = 'pdf-back'
    back.textContent = '返回目录'
    h.append(back)
  }
  copy.prepend(nav)
}

export default function PrintCopy({ job, done }: { job: PrintJob; done: (error?: string) => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const copy = root.current!
    const afterPrint = () => done()
    async function prepare() {
      const target = await job.target
      if (target === null) return done()
      copy.querySelectorAll('details').forEach(section => { section.open = true })
      const deadline = Date.now() + 15000
      while (copy.isConnected && copy.querySelector('img:not([src]), .md-diagram:not(:has(svg, small))')) {
        if (Date.now() >= deadline) throw new Error('图片或图表加载超时，请重试')
        await new Promise(r => setTimeout(r, 60))
      }
      if (!copy.isConnected) return
      linkContents(copy, job.title)
      await Promise.all([...copy.querySelectorAll('img')].map(img => {
        img.loading = 'eager'
        return img.decode().catch(() => {})
      }))
      await document.fonts.ready
      if (!copy.isConnected) return
      if (window.chrome?.webview) {
        window.addEventListener('afterprint', afterPrint, { once: true })
        window.chrome.webview.postMessage(`pdf:${job.name}`)
      } else if (!job.target) {
        window.addEventListener('afterprint', afterPrint, { once: true })
        window.print()
      } else {
        const { makePdf } = await import('./pdf')
        await saveFile(job.name, await makePdf(copy, job.title), target)
        done()
      }
    }
    void prepare().catch(err => done(err instanceof Error ? err.message : 'PDF 导出失败'))
    return () => window.removeEventListener('afterprint', afterPrint)
  }, [job])
  return <div className="print-copy" ref={root} aria-hidden="true"><Markdown body={job.body} preview /></div>
}
