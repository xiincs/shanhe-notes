import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'

export async function makePdf(copy: HTMLElement) {
  const pdf = new jsPDF({ compress: true })
  const origin = copy.getBoundingClientRect().top
  const lines = document.createRange()
  lines.selectNodeContents(copy)
  const boxes = Array.from(lines.getClientRects()).filter(rect => rect.height < 80)
  const pageHeight = Math.floor(copy.offsetWidth * 267 / 180)
  for (let top = 0; top < copy.scrollHeight;) {
    let end = Math.min(top + pageHeight, copy.scrollHeight)
    for (const box of boxes) {
      if (box.top - origin < end && box.bottom - origin > end && box.top - origin > top + pageHeight / 2)
        end = Math.floor(box.top - origin)
    }
    const canvas = await html2canvas(copy, {
      y: top, height: end - top, scale: 2, backgroundColor: '#fff',
      onclone(doc) {
        const page = doc.querySelector<HTMLElement>('.print-copy')!
        page.style.color = '#222'
        page.style.background = '#fff'
      },
    })
    if (top) pdf.addPage()
    pdf.addImage(canvas, 'PNG', 15, 15, 180, 180 * canvas.height / canvas.width)
    top = end
  }
  return pdf.output('blob')
}
