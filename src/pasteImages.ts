import type { EditorView } from '@codemirror/view'
import type { ChangeDesc } from '@codemirror/state'
import { imageReferences, storeImage } from './transfer'
import { isWechatImage } from './wechatImage'
import { packaged } from './mode'

async function download(url: string, signal: AbortSignal) {
  const windows = packaged && !!window.chrome?.webview
  const endpoint = windows ? 'https://wechat.shanhe.invalid/image' : '/api/v1/admin/wechat-image'
  const response = await fetch(endpoint + '?url=' + encodeURIComponent(url), {
    method: windows ? 'GET' : 'POST', signal, cache: 'no-store',
  })
  if (!response.ok) throw new Error('图片下载失败')
  const blob = await response.blob()
  if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type) || !blob.size || blob.size > 20 * 1024 * 1024)
    throw new Error('图片格式或大小不支持')
  return new File([blob], 'image.' + blob.type.slice(6).replace('jpeg', 'jpg'), { type: blob.type })
}

type Reference = { from: number; to: number; url: string }

export function pasteImages(notify: (message: string) => void) {
  const pending = new Set<Reference>()
  const controller = new AbortController()
  const { signal } = controller
  return {
    destroy: () => controller.abort(),
    map(changes: ChangeDesc) {
      for (const ref of pending) {
        ref.from = changes.mapPos(ref.from, 1)
        ref.to = changes.mapPos(ref.to, -1)
      }
    },
    async save(view: EditorView, text: string, starts: number[]) {
      const groups = new Map<string, Reference[]>()
      for (const { url, from } of imageReferences(text)) {
        if (!isWechatImage(url)) continue
        const key = url.split('#')[0].replace(/^http:/i, 'https:')
        const refs = groups.get(key) ?? []
        for (const start of starts) {
          const ref = { url, from: start + from, to: start + from + url.length }
          pending.add(ref)
          refs.push(ref)
        }
        groups.set(key, refs)
      }
      if (!groups.size) return
      const jobs = groups.entries()
      let failed = 0
      let saved = 0
      const current = (ref: Reference) => ref.to > ref.from && view.state.sliceDoc(ref.from, ref.to) === ref.url
      async function worker() {
        for (const [url, refs] of jobs) {
          if (signal.aborted) return
          try {
            if (!refs.some(current)) continue
            const file = await download(url, signal)
            if (signal.aborted || !refs.some(current)) continue
            const insert = await storeImage(file)
            if (signal.aborted) return
            const changes = refs.filter(current).map(({ from, to }) => ({ from, to, insert }))
            if (changes.length) {
              view.dispatch({ changes, userEvent: 'input.paste.image' })
              saved++
            }
          } catch {
            failed++
          } finally {
            refs.forEach(ref => pending.delete(ref))
          }
        }
      }
      notify('正在保存 ' + groups.size + ' 张图片')
      await Promise.all([worker(), worker(), worker()])
      if (!signal.aborted) notify('已保存 ' + saved + ' 张图片' + (failed ? '，' + failed + ' 张失败，已保留原链接' : ''))
    },
  }
}
