import type { MenuItem } from './ContextMenu'
import { prepareSvg } from './image'
import { localFiles } from './mode'
import { chooseFile, fileName, saveFile } from './transfer'

const escapeHtml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const escapeMarkdown = (s: string) => s.replace(/([\\[\]*_`<>])/g, '\\$1').replaceAll('&', '&amp;')

// Keep other attributes and CSS declarations intact when resizing existing HTML.
function resize(source: string, percent: number) {
  const zoom = 'zoom:' + percent + '%;'
  for (const match of source.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) {
    if (match[1].toLowerCase() !== 'style') continue
    const css = match[3].split(';').filter(rule => rule.trim() && !/^\s*zoom\s*:/i.test(rule))
    const from = match.index! + match[0].length - match[3].length - 1
    return source.slice(0, from) + [...css, zoom].join(';') + source.slice(from + match[3].length)
  }
  return source.replace(/\s*\/?>(\s*)$/, ' style="' + zoom + '" />$1')
}

function png(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject()))
}

async function originalSvg(image: HTMLImageElement, src: string) {
  const url = image.currentSrc || image.src
  if (localFiles && url.startsWith('https://images.shanhe.invalid/'))
    return (await import('./localFolder')).readAsset(src)
  const response = await fetch(url)
  if (!response.ok) throw new Error('无法读取 SVG')
  return prepareSvg(new File([await response.blob()], 'image.svg'), 24 * 1024 * 1024)
}

export function imageMenu(block: HTMLElement, notify: (message: string) => void): MenuItem[] {
  const read = { action: 'read', source: '' }
  block.dispatchEvent(new CustomEvent('notes:object', { detail: read }))
  const { source } = read
  const run = (action: string, replacement?: string) =>
    block.dispatchEvent(new CustomEvent('notes:object', { detail: { action, replacement } }))
  const { src = '', alt = '', title = '', zoom } = block.querySelector<HTMLElement>('[data-src]')?.dataset ?? {}
  const image = block.querySelector('img')
  const svg = /\.svg(?:[?#]|$)/i.test(src)
  const html = /^<img/i.test(source)
  const tag = html ? source : '<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '"' +
    (title ? ' title="' + escapeHtml(title) + '"' : '') + ' />'
  const url = src.replaceAll('&', '&amp;').replaceAll('<', '%3C').replaceAll('>', '%3E')
  const path = /[\s()]/.test(url) ? '<' + url + '>' : url
  const markdown = '![' + escapeMarkdown(alt) + '](' + path +
    (title ? ' "' + escapeMarkdown(title).replaceAll('"', '\\"') + '"' : '') + ')'
  const copy = (text: string) => navigator.clipboard.writeText(text)
  return [
    { label: '选中图片代码', icon: 'select', run: () => run('source') },
    { label: '编辑图片', icon: 'pen', run: () => run('edit') },
    { label: '缩放图片', icon: 'focus', disabled: !src, divider: true, run: () => {},
      children: [25, 33, 50, 67, 80, 100, 150, 200].map(percent => ({
        label: percent + '%', icon: Number(zoom) === percent ? 'check' : 'image',
        divider: percent === 100 || percent === 150,
        run: () => run('replace', resize(tag, percent)),
      })) },
    { label: '切换图片语法', icon: 'code', disabled: !src, run: () => {}, children: [
      { label: 'HTML <img>', icon: 'code', disabled: html, run: () => run('replace', tag) },
      { label: Number(zoom) !== 100 ? 'Markdown（重置缩放）' : 'Markdown', icon: 'md',
        disabled: !html, run: () => run('replace', markdown) },
    ] },
    { label: '复制图片代码', icon: 'copy', divider: true, run: () => copy(source) },
    { label: '复制图片地址', icon: 'link', disabled: !src, run: () => copy(src) },
    { label: '复制图片内容', icon: 'image', disabled: !image?.naturalWidth, run: async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(image!) })])
      } catch { notify('无法复制图片，请检查跨域限制或剪贴板权限') }
    } },
    { label: svg ? '另存为 SVG…' : '另存为 PNG…', icon: 'export', disabled: !image?.naturalWidth, run: async () => {
      try {
        const name = fileName(alt || '图片').replace(/\.(?:svg|png)$/i, '') + (svg ? '.svg' : '.png')
        const target = await chooseFile(name)
        if (target !== null) await saveFile(name, await (svg ? originalSvg(image!, src) : png(image!)), target)
      } catch { notify('无法保存图片，请检查跨域限制或文件权限') }
    } },
    { label: '移除图片引用', icon: 'trash', divider: true, run: () => run('delete') },
  ]
}
