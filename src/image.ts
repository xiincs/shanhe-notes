const maxEdge = 1600
const serverLimit = 8 * 1024 * 1024

// Scales an image down to maxEdge and prefers WebP so uploads stay small.
export async function prepareImage(file: File): Promise<File> {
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
