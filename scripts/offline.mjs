// Only the static application shell is offline-capable. Never cache an API,
// an auth redirect, a feed or a protected /media/ response.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const resources = [
  '/',
  '/brand.svg',
  '/brand-mark.svg',
  '/manifest.webmanifest',
  '/notes-192.png',
  '/notes-512.png',
  '/network.svg',
  '/workbench-loop.webp',
  ...readdirSync('dist/assets')
    .filter((x) => /\.(css|js|woff2)$/.test(x))
    .map((x) => '/assets/' + x),
]
const hash = createHash('sha256')
for (const path of resources)
  hash.update(path).update(readFileSync(path === '/' ? 'dist/index.html' : 'dist' + path))
const key = 'shanhe-shell-' + hash.digest('hex').slice(0, 16)
writeFileSync(
  'dist/sw.js',
  `const name = '${key}'
const paths = ${JSON.stringify(resources)}
self.addEventListener('install',e => e.waitUntil(caches.open(name).then(c=>c.addAll(paths))))
self.addEventListener('activate',e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if(k.startsWith('shanhe-shell-') && k!==name) await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e => {
  const url = new URL(e.request.url)
  if(e.request.method!=='GET'||url.origin!==location.origin) return
  if(e.request.mode==='navigate' && /^\\/local(?:\\/|$)/.test(url.pathname)){
    e.respondWith(caches.open(name).then(c=>c.match('/')))
  } else if(e.request.mode==='navigate' && url.pathname==='/') {
    e.respondWith(fetch(e.request).catch(()=>Response.redirect(url.origin+'/local',302)))
  } else if(paths.includes(url.pathname) && url.pathname!=='/' && !url.search) {
    e.respondWith(caches.open(name).then(async c=>(await c.match(url.pathname)) || fetch(e.request)))
  }
})
`,
)
