import { defineConfig, loadEnv } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const title = env.VITE_NOTES_TITLE || '山河笔记'
  if (!env.VITE_NOTES_SITE) {
    if (mode === 'device') throw Error('Set VITE_NOTES_SITE for device sync')
    console.warn('VITE_NOTES_SITE unset. Web uses its own origin. Set it before building native clients.')
  }
  for (const key of ['VITE_NOTES_SITE', 'VITE_NOTES_DIRECT', 'VITE_NOTES_HOME', 'VITE_ECOSYSTEM_URL']) {
    const value = env[key]
    if (!value) continue
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password ||
      (['VITE_NOTES_SITE', 'VITE_NOTES_DIRECT'].includes(key) && url.origin !== value))
      throw Error('Invalid HTTPS URL for ' + key)
  }
  return {
    build: { license: { fileName: 'licenses/dependencies.md' } },
    plugins: [{
      name: 'notes-brand',
      transformIndexHtml(html) {
        const escaped = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
        return html.replaceAll('山河笔记', () => escaped)
      },
      writeBundle(options) {
        const path = join(options.dir!, 'manifest.webmanifest')
        const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
        writeFileSync(path, JSON.stringify({ ...manifest, name: title, short_name: title }))
      },
    }],
    server: {
      port: 5191,
      strictPort: true,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:4191',
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('proxyReq', (request, incoming) => {
              const host = incoming.headers.host
              if (host === '127.0.0.1:5191' && incoming.headers.origin === 'http://' + host) {
                request.setHeader('Origin', 'http://127.0.0.1:4191')
              }
            })
          },
        },
        '/media': 'http://127.0.0.1:4191',
        '/downloads': 'http://127.0.0.1:4191',
        '/feed.xml': 'http://127.0.0.1:4191',
      },
    },
  }
})
