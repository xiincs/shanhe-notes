import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'

const pad = 15
const width = 180

function pageStarts(copy: HTMLElement, origin: number, height: number) {
  const text = document.createRange()
  text.selectNodeContents(copy)
  const keep = [...text.getClientRects()].filter(r => r.height < 80)
  for (const el of copy.querySelectorAll('figure, img, tr, .md-code, .katex-display, .md-diagram')) {
    const box = el.getBoundingClientRect()
    if (box.height < height) keep.push(box)
  }
  for (const h of copy.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const r = h.getBoundingClientRect()
    keep.push(new DOMRect(r.x, r.y, r.width, r.height + 34))
  }
  const boxes = keep.map(r => ({ start: Math.floor(r.top - origin), end: Math.ceil(r.bottom - origin) }))
    .sort((a, b) => a.start - b.start)
  const starts = [0]
  let i = 0
  while (starts.at(-1)! + height < copy.scrollHeight) {
    const top = starts.at(-1)!
    let end = top + height
    while (i < boxes.length && boxes[i].start < end) i++
    // Work backwards across overlapping text and keep-together rectangles.
    for (let j = i - 1; j >= 0 && boxes[j].start > top; j--) {
      if (boxes[j].end > end) end = boxes[j].start
    }
    starts.push(end)
  }
  return starts
}

export async function makePdf(copy: HTMLElement, title: string) {
  const pdf = new jsPDF({ compress: true, format: 'a4', unit: 'mm' })
  pdf.setProperties({ title })
  const origin = copy.getBoundingClientRect()
  const mm = width / origin.width
  const starts = pageStarts(copy, origin.top, Math.floor(263 / mm))
  const targets = new Map<string, { pageNumber: number; top: number }>()
  for (const el of copy.querySelectorAll<HTMLElement>('[id]')) {
    const y = el.getBoundingClientRect().top - origin.top
    let index = 0
    while (index + 1 < starts.length && starts[index + 1] <= y) index++
    targets.set(el.id, { pageNumber: index + 1, top: Math.max(0, pad + (y - starts[index]) * mm - 3) })
  }
  const parents: { depth: number; item: unknown }[] = []
  // Encode bookmarks as PDF UTF-16BE hex strings. Raw Unicode in a
  // literal string can produce unmatched delimiters in the binary PDF.
  Object.assign(pdf.outline, {
    makeString(value: string) {
      let hex = 'FEFF'
      for (let i = 0; i < value.length; i++) hex += value.charCodeAt(i).toString(16).padStart(4, '0')
      return '<' + hex + '>'
    },
  })
  for (const h of copy.querySelectorAll<HTMLElement>('.notes-markdown :is(h1,h2,h3,h4,h5,h6)[id]')) {
    const dest = targets.get(h.id)
    if (!dest) continue
    const depth = Number(h.tagName[1])
    const label = h.cloneNode(true) as HTMLElement
    label.querySelectorAll('.katex-mathml').forEach(el => el.remove())
    while (parents.length && parents.at(-1)!.depth >= depth) parents.pop()
    const item = pdf.outline.add(parents.at(-1)?.item ?? null, label.textContent?.trim() || '未命名章节', { pageNumber: dest.pageNumber })
    parents.push({ depth, item })
  }
  const links = [...copy.querySelectorAll<HTMLAnchorElement>('a[href]')].flatMap(a => {
    const target = a.getAttribute('href')?.startsWith('#') ? targets.get(a.hash.slice(1)) :
      /^(https?:|mailto:)/.test(a.protocol) ? { url: a.href } : undefined
    return target ? [...a.getClientRects()].map(rect => ({ rect, target })) : []
  })
  // html2canvas otherwise lays out the entire book again for every page.
  // Keep a neighboring block on each side for margins and first/last-child rules.
  const blocks = [...copy.querySelectorAll(':scope > .notes-markdown > *')].map(el => {
    const rect = el.getBoundingClientRect()
    return { el, top: rect.top - origin.top, bottom: rect.bottom - origin.top }
  })
  let batch = document.createElement('canvas')
  let batchTop = -1
  let batchEnd = -1
  for (let i = 0; i < starts.length; i++) {
    const top = starts[i]
    const end = starts[i + 1] ?? Math.max(1, copy.scrollHeight)
    if (top >= batchEnd) {
      batch.width = batch.height = 0
      batchTop = top
      batchEnd = end
      for (let j = i + 1; j < Math.min(i + 4, starts.length); j++) {
        const bottom = starts[j + 1] ?? copy.scrollHeight
        if ((bottom - top) * copy.scrollWidth > 3000000 || bottom - top > 7200) break
        batchEnd = bottom
      }
      const first = Math.max(0, blocks.findIndex(b => b.bottom >= top) - 1)
      let last = blocks.length - 1
      while (last > first && blocks[last - 1].top >= batchEnd) last--
      const skip = new Set(blocks.filter((_, j) => j < first || j > last).map(b => b.el))
      batch = await html2canvas(copy, {
        y: top, height: batchEnd - top, scale: 1.5, backgroundColor: '#fff', logging: false, useCORS: true,
        ignoreElements: el => skip.has(el) || (el.parentElement === copy.parentElement && el !== copy),
        onclone: (_, root) => {
          const body = root.querySelector<HTMLElement>(':scope > .notes-markdown')
          if (!first || !body?.firstElementChild) return
          const offset = body.firstElementChild.getBoundingClientRect().top - root.getBoundingClientRect().top
          body.style.position = 'relative'
          body.style.top = (blocks[first].top - offset) + 'px'
        },
      })
    }
    const canvas = document.createElement('canvas')
    canvas.width = batch.width
    canvas.height = Math.max(1, Math.round((end - batchTop) * 1.5) - Math.round((top - batchTop) * 1.5))
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(batch, 0, -Math.round((top - batchTop) * 1.5))
    if (end === batchEnd) batch.width = batch.height = 0
    if (i) pdf.addPage()
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', pad, pad, width, width * canvas.height / canvas.width)
    canvas.width = canvas.height = 0
    pdf.setTextColor('#627186').setFontSize(9).text((i + 1) + ' / ' + starts.length, 105, 288, { align: 'center' })
    for (const { rect, target } of links) {
      const y = rect.top - origin.top - top
      if (y < 0 || y >= end - top || !rect.width || !rect.height) continue
      pdf.link(pad + (rect.left - origin.left) * mm, pad + y * mm, rect.width * mm, rect.height * mm, { ...target })
    }
  }
  return pdf.output('blob')
}
