import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'

const pad = 15
const width = 180

function pageStarts(copy: HTMLElement, origin: number, height: number) {
  const text = document.createRange()
  text.selectNodeContents(copy)
  const keep = [...text.getClientRects()].filter(r => r.height < 80)
  for (const el of copy.querySelectorAll('figure, img, tr, .md-code, .katex-display, .md-diagram, .pdf-toc a')) {
    const box = el.getBoundingClientRect()
    if (box.height < height) keep.push(box)
  }
  for (const h of copy.querySelectorAll('h1,h2,h3,h4,h5,h6,.pdf-toc > div')) {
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
  for (const a of copy.querySelectorAll<HTMLAnchorElement>('.pdf-toc a')) {
    const dest = targets.get(a.hash.slice(1))
    if (!dest) continue
    const depth = Number(a.dataset.level)
    while (parents.length && parents.at(-1)!.depth >= depth) parents.pop()
    const item = pdf.outline.add(parents.at(-1)?.item ?? null, a.textContent || '', { pageNumber: dest.pageNumber })
    parents.push({ depth, item })
  }
  const links = [...copy.querySelectorAll<HTMLAnchorElement>('a[href]')].flatMap(a => {
    const target = a.getAttribute('href')?.startsWith('#') ? targets.get(a.hash.slice(1)) :
      /^(https?:|mailto:)/.test(a.protocol) ? { url: a.href } : undefined
    return target ? [...a.getClientRects()].map(rect => ({ rect, target })) : []
  })
  for (let i = 0; i < starts.length; i++) {
    const top = starts[i]
    const end = starts[i + 1] ?? Math.max(1, copy.scrollHeight)
    const canvas = await html2canvas(copy, {
      y: top, height: end - top, scale: 2, backgroundColor: '#fff', logging: false, useCORS: true,
      ignoreElements: element => element.parentElement === copy.parentElement && element !== copy,
    })
    if (i) pdf.addPage()
    pdf.addImage(canvas, 'PNG', pad, pad, width, width * canvas.height / canvas.width)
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
