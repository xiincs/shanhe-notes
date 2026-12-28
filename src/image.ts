const maxEdge = 1600
const serverLimit = 8 * 1024 * 1024

export const svgType = 'image/svg+xml'
export const isSvg = (file: File) => file.type.split(';', 1)[0] === svgType || /\.svg$/i.test(file.name)
export const isImage = (file: File) => file.type.startsWith('image/') || isSvg(file)

// Parse only for validation. Re-serializing XML can change text, namespaces
// and paint servers. Store the original bytes, even for viewBox-only files.
export async function prepareSvg(file: File, limit = serverLimit) {
  if (file.size > limit) throw new Error('SVG 文件不能超过 ' + limit / 1024 / 1024 + ' MB')
  const text = await file.text()
  if (/<!ENTITY\s|<\?xml-stylesheet\s/i.test(text)) throw new Error('请使用不含 XML 实体或外部样式表的 SVG')
  const doc = new DOMParser().parseFromString(text, svgType)
  if (doc.documentElement.localName !== 'svg' || doc.documentElement.namespaceURI !== 'http://www.w3.org/2000/svg' ||
      doc.querySelector('parsererror'))
    throw new Error('无法读取 SVG，请检查文件格式')
  for (const element of doc.getElementsByTagName('*')) {
    if (element.localName.toLowerCase() === 'script' ||
        Array.from(element.attributes).some(a => /^on/i.test(a.localName) ||
          (a.localName === 'href' && /^\s*javascript:/i.test(a.value))))
      throw new Error('SVG 包含脚本，请导出静态版本后重试')
  }
  return file.type === svgType && /\.svg$/i.test(file.name) ? file
    : new File([file], file.name.replace(/(?:\.svg)?$/i, '.svg'), { type: svgType, lastModified: file.lastModified })
}

// Only raster formats go through bitmap scaling and WebP conversion.
export async function prepareImage(file: File): Promise<File> {
  if (isSvg(file)) return prepareSvg(file)
  if (!file.type.startsWith('image/')) throw new Error('仅支持图片文件')
  if (file.size > 20 * 1024 * 1024) throw new Error('图片过大，请选择 20 MB 以内的图片')
  const directTypes = ['image/jpeg', 'image/png', 'image/webp']

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('无法读取这张图片')
  }
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024 && directTypes.includes(file.type)) {
    bitmap.close()
    return file
  }
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('浏览器无法处理这张图片')
  }
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86))
  if (!blob) throw new Error('图片压缩失败')
  if (blob.size > serverLimit) throw new Error('图片过大，压缩后仍超过 8 MB')
  const name = file.name.replace(/\.[^.]+$/, '') || 'image'
  return new File([blob], name + (blob.type === 'image/png' ? '.png' : '.webp'), { type: blob.type })
}
