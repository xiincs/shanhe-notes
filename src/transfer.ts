import { api, webApi, ApiError, type Note, type NoteInput } from './data'
import { isSvg, prepareImage, prepareSvg, svgType } from './image'
import { cloud, device, localFiles, packaged } from './mode'
import { validPath } from './Volumes'
import { zipSync, unzipSync, strToU8, type Zippable } from 'fflate'

export const fileName = (title: string) => (title.trim() || '未命名').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
const max = 64 * 1024 * 1024
type Destination = { createWritable(): Promise<WritableStream<Blob>> }

export async function chooseFile(name: string) {
  const picker = window.showSaveFilePicker
  if (window.ShanheFiles) return
  if (!picker) throw new Error('当前环境无法选择保存路径，请使用桌面版或最新版 Edge、Chrome')
  try {
    return await picker.call(window, { suggestedName: name })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
}

export async function saveFile(name: string, data: Blob, target?: Destination | null) {
  if (target === null) return
  if (target) {
    const stream = await target.createWritable()
    const writer = stream.getWriter()
    await writer.write(data)
    await writer.close()
    return
  }
  const android = window.ShanheFiles
  if (android) {
    const reader = new FileReader()
    reader.onload = () => {
      // Keep each WebView message small, even for a library containing photos.
      const raw = String(reader.result).split(',')[1]
      android.begin(name)
      for (let i = 0; i < raw.length; i += 128 * 1024) android.append(raw.slice(i, i + 128 * 1024))
      android.finish()
    }
    reader.readAsDataURL(data)
    return
  }
  throw new Error('无法保存文件')
}

export async function exportText(title: string, body: string) {
  const name = fileName(title) + '.md'
  await saveFile(name, new Blob([body]), await chooseFile(name))
}
export async function storeImage(file: File) {
  if (localFiles) return (await import('./localFolder')).storeAsset(
    isSvg(file) ? await prepareSvg(file, 24 * 1024 * 1024) : file,
  )
  const preserve =
    file.type === 'image/gif' && file.size <= 8 * 1024 * 1024 ||
    device && !isSvg(file) && file.size <= 8 * 1024 * 1024 && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
  if (preserve) {
    // Keep the original bytes for local diagrams, including small text.
    const bitmap = await createImageBitmap(file)
    bitmap.close()
  }
  const prepared = preserve ? file : await prepareImage(file)
  const form = new FormData()
  form.append('file', prepared, prepared.name)
  const result = await api<{ url: string }>('/api/v1/admin/media', { method: 'POST', body: form })
  return result.url
}

type DocumentFile = { title: string; body: string; path: string; tags: string[]; pinned: boolean }
type Info = Omit<DocumentFile, 'body'> & { file: string }

// Explicit one-way copy only. Local editor saves still use the device/file API.
export async function uploadPrivateCopy(source: Pick<NoteInput, 'title' | 'body' | 'tags'>) {
  if (!device || cloud || !source.title.trim()) throw new Error('请先填写文件名')
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('上传超时，请先检查知识库收件箱再重试'))
    }, 45000)
  })
  try {
    return await Promise.race([copyToLibrary(source, controller.signal), timeout])
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

async function copyToLibrary(source: Pick<NoteInput, 'title' | 'body' | 'tags'>, signal: AbortSignal) {
  const { remote } = await import('./sync')
  const send = <T,>(path: string, body: FormData | string) => {
    signal.throwIfAborted()
    const init = { method: 'POST', body, signal }
    return packaged ? remote<T>(path, init) : webApi<T>('/api/v1/' + path, init)
  }
  const assets = new Map<string, string>()
  const pending = new Set<string>()
  await images(source.body, async url => {
    if (!/^(?:https?:|data:|#|\/\/)/i.test(url) && url !== '/network.svg') pending.add(url)
    return url
  })
  const urls = pending.values()
  async function uploadImages() {
    for (const url of urls) {
      signal.throwIfAborted()
      await uploadImage(url)
    }
  }
  async function uploadImage(url: string) {
    const blob = localFiles ? await (await import('./localFolder')).readAsset(url)
      : await (await import('./device')).readMedia(url)
    if (!blob) throw new Error('找不到图片 ' + url)
    const file = blob instanceof File ? blob : new File([blob], url.split('/').pop()!, { type: blob.type })
    const form = new FormData()
    form.append('file', await prepareImage(file))
    const saved = await send<{ url: string }>('admin/media', form)
    assets.set(url, saved.url)
  }
  // Bound simultaneous bitmap decodes and overlap media requests.
  await Promise.all([uploadImages(), uploadImages()])
  const body = pending.size ? await images(source.body, async url => assets.get(url) ?? url) : source.body
  if (new Blob([body]).size > 400000) throw new Error('站长库每篇正文最多 400,000 字节，请分篇保存')
  const stem = [...source.title.trim()].slice(0, 120).join('')
  for (let number = 1; number <= 20; number++) {
    const title = number === 1 ? stem : [...stem].slice(0, 112).join('') + ' (' + number + ')'
    try {
      return await send<Note>('admin/notes', JSON.stringify({
        title, body, tags: source.tags, notebook: '收件箱', pinned: false, visibility: 'private',
      }))
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error
    }
  }
  throw new Error('同名笔记过多，请更改文件名再上传')
}

// Preserve code samples and the original <img> markup. Only rewrite the URL.
export async function images(body: string, replace: (url: string) => Promise<string>) {
  let result = ''
  let cursor = 0
  for (const { url, from } of imageReferences(body)) {
    result += body.slice(cursor, from) + await replace(url)
    cursor = from + url.length
  }
  return result + body.slice(cursor)
}

export function* imageReferences(body: string) {
  let offset = 0
  let fence = ''
  const lines = body.split('\n')
  const image =
    /(`+)[^`]*?\1|!\[[^\]\n]*\]\(\s*(?:<([^>]+)>|([^\s)]+))|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const start = offset
    offset += line.length + 1
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence)) fence = ''
      continue
    }
    if (fence || !/!\[|<img/i.test(line)) continue
    for (const m of line.matchAll(image)) {
      const url = m[2] || m[3] || m[4]
      if (!url) continue
      yield { url, from: start + m.index! + m[0].lastIndexOf(url) }
    }
  }
}

export async function exportZip(docs: DocumentFile[], name: string, target = chooseFile(fileName(name) + '.zip')) {
  const destination = await target
  if (destination === null) return
  const entries: Zippable = Object.create(null)
  const info: Info[] = []
  let size = 0
  const add = (path: string, data: Uint8Array) => {
    size += data.length
    if (size > max - 65536) throw new Error('总大小超过 64 MB，请分篇导出')
    entries[path] = data
  }
  for (const { body, ...meta } of docs) {
    const folder = docs.length === 1 ? '' : meta.path.split('/').map(fileName).join('/') + '/'
    let file = folder + fileName(meta.title) + '.md'
    if (entries[file]) file = folder + fileName(meta.title) + '-' + (info.length + 1) + '.md'
    const resolved = new Map<string, string>()
    const text = await images(body, async (url) => {
      const relative = localFiles && !/^(?:[a-z]+:|\/|#)/i.test(url)
      if (!relative && !/^\/media\/[A-Za-z0-9_-]+\.(png|jpg|webp|gif|svg)$/.test(url) && url !== '/network.svg') return url
      if (resolved.has(url)) return resolved.get(url)!
      let blob: Blob | undefined
      if (relative) blob = await (await import('./localFolder')).readAsset(url)
      else if (device && url !== '/network.svg') blob = await (await import('./device')).readMedia(url)
      else {
        const response = await fetch(url)
        if (response.ok) blob = await response.blob()
      }
      if (!blob) throw new Error('未找到图片 ' + url)
      const original =
        blob instanceof File && /^[\p{L}\p{N}_.-]+\.(png|jpg|jpeg|webp|gif|svg)$/iu.test(blob.name) ? blob.name : ''
      const fallback = relative ? 'image-' + resolved.size + '.' + (blob as File).name.split('.').pop() : url.split('/').pop()
      let path = 'assets/' + (original || fallback)
      if (entries[folder + path]) path = 'assets/' + fallback
      add(folder + path, new Uint8Array(await blob.arrayBuffer()))
      resolved.set(url, path)
      return path
    })
    add(file, strToU8(text))
    info.push({ ...meta, file })
  }
  add('shanhe.json', strToU8(JSON.stringify(info, null, 2)))
  const zip = zipSync(entries, { level: 1 })
  await saveFile(fileName(name) + '.zip', new Blob([zip as BlobPart], { type: 'application/zip' }), destination)
}
export async function exportLibrary(notes: Note[]) {
  const docs: DocumentFile[] = []
  const name = '山河笔记-' + new Date().toISOString().slice(0, 10)
  const target = chooseFile(name + '.zip')
  if ((await target) === null) return
  for (const note of notes) {
    const full = await api<Note>('/api/v1/notes/' + note.id + '?raw=1')
    docs.push({
      title: full.title,
      body: full.body ?? '',
      path: full.notebook || '收件箱',
      tags: full.tags,
      pinned: full.pinned,
    })
  }
  if (!docs.length) throw new Error('暂时没有可导出的笔记')
  await exportZip(docs, name, target)
}

const formats: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  png: 'image/png',
  gif: 'image/gif',
  svg: svgType,
}
function normalize(path: string) {
  const parts: string[] = []
  for (const p of path.replaceAll('\\', '/').split('/')) {
    if (p === '..') parts.pop()
    else if (p && p !== '.') parts.push(p)
  }
  return parts.join('/')
}

const zipNameDecoders = ['utf-8', 'gbk'].map(
  (encoding) => new TextDecoder(encoding, { fatal: true }),
)

function decodeZipPath(path: string) {
  // fflate exposes unflagged ZIP names as one character per byte.
  if (!/[\x80-\xff]/.test(path) || /[^\x00-\xff]/.test(path)) return path
  const bytes = Uint8Array.from(path, (char) => char.charCodeAt(0))
  for (const decoder of zipNameDecoders) {
    try {
      return decoder.decode(bytes)
    } catch {
      // Try the next encoding, preserving the original if neither matches.
    }
  }
  return path
}

export async function importFiles(files: File[], target: string, titles: string[]) {
  const input = new Map<string, File>()
  let size = 0
  function check(bytes: number) {
    size += bytes
    if (size > max) throw new Error('单次导入上限为 64 MB')
  }
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      if (file.size > max) throw new Error('压缩包过大')
      const bundle = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter(item) {
          if (item.name.endsWith('/') || item.name.startsWith('__MACOSX/')) return false
          check(item.originalSize)
          return true
        },
      })
      for (const [path, bytes] of Object.entries(bundle)) {
        const name = normalize(decodeZipPath(path))
        if (input.has(name)) throw new Error('压缩包中包含重名文件')
        input.set(
          name,
          new File([bytes as BlobPart], name.split('/').pop()!, {
            type: formats[name.split('.').pop()!.toLowerCase()] || '',
          }),
        )
      }
    } else {
      check(file.size)
      const name = normalize(file.webkitRelativePath || file.name)
      if (input.has(name)) throw new Error('包含重名文件，请打包 ZIP 后导入')
      input.set(name, file)
    }
  }
  let metadata: Info[] = []
  if (input.has('shanhe.json')) {
    const info = JSON.parse(await input.get('shanhe.json')!.text())
    if (Array.isArray(info)) metadata = info
  }
  const docs: DocumentFile[] = []
  const missing = new Set<string>()
  const saved = new Map<string, string>()
  const names = new Set(titles.map((t) => t.toLowerCase()))
  for (const [path, file] of input) {
    if (!/\.(md|markdown|txt)$/i.test(path)) continue
    if ((!device || cloud) && file.size > 400000) throw new Error(file.name + ' 超过 400,000 字节')
    const info = metadata.find((item) => item?.file === path)
    const folder = path.slice(0, path.length - file.name.length)
    const raw = new TextDecoder('utf-8', { fatal: true })
      .decode(await file.arrayBuffer())
      .replace(/\r\n?/g, '\n')
    const body = await images(raw, async (url) => {
      if (/^(?:[a-z]+:|\/|#)/i.test(url)) return url
      let key = url
      try {
        key = decodeURIComponent(url)
      } catch {
        /* literal percent */
      }
      key = normalize(folder + key)
      if (!input.has(key) && input.has(key.split('/').pop()!)) key = key.split('/').pop()!
      const asset = input.get(key)
      if (
        asset?.name === 'network.svg' &&
        (await asset.text()) === (await (await fetch('/network.svg')).text())
      )
        return '/network.svg'
      if (!asset || !/\.(jpe?g|png|webp|gif|svg)$/i.test(key)) {
        missing.add(url)
        return url
      }
      if (!saved.has(key)) saved.set(key, await storeImage(asset))
      return saved.get(key)!
    })
    const stem =
      (typeof info?.title === 'string' ? info.title.trim() : '') ||
      file.name.replace(/\.[^.]+$/, '') ||
      '未命名'
    let title = stem.slice(0, 120)
    for (let i = 2; names.has(title.toLowerCase()); i++) title = stem.slice(0, 108) + ' (' + i + ')'
    names.add(title.toLowerCase())
    const tags = Array.isArray(info?.tags)
      ? info.tags.filter((t) => typeof t === 'string' && t.length <= 24).slice(0, 12)
      : []
    const book =
      (typeof info?.path === 'string' && validPath(info.path)) || validPath(folder.slice(0, -1)) || target
    docs.push({ title, path: book, body, tags, pinned: info?.pinned === true })
  }
  if (!docs.length) throw new Error('请选取 Markdown 文档或含文档与图片的 ZIP 包')
  return { docs, missing: missing.size }
}
