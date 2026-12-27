import { device } from './mode'
import { useRef, useEffect, useState } from 'react'
import { LayoutGrid } from './Ink'
const endpoint = import.meta.env.VITE_ECOSYSTEM_URL
interface Application {
  slug: string
  name: string
  url: string
  shortName?: string
  description?: string
  sortOrder?: number
  navigation?: { showApplication?: boolean }
}
interface Manifest {
  brand: { name: string; url: string; logo?: { default?: string } }
  applications: Record<string, Application>
  features?: { appSwitcher?: boolean }
  navigation?: { maxVisibleItems?: number; separator?: string; showAppSwitcher?: boolean; showRoot?: boolean; showApplication?: boolean }
}

let cached: Manifest | undefined
let pending: Promise<Manifest> | undefined
let expires = 0
const safe = (url: string) => typeof url === 'string' && url.startsWith('https://')

async function manifestData() {
  if (cached && Date.now() < expires) return cached
  if (!pending) pending = fetch(endpoint, { signal: AbortSignal.timeout(8000), credentials: 'omit' })
    .then(async response => {
      if (!response.ok) throw Error('Navigation unavailable')
      const next: Manifest = await response.json()
      if (!safe(next.brand.url) || !safe(next.applications.notes.url)) throw Error('Invalid navigation')
      const age = response.headers.get('Cache-Control')?.match(/max-age=(\d+)/i)
      expires = Date.now() + Number(age?.[1] ?? 120) * 1000
      cached = next
      return next
    }).finally(() => { pending = undefined })
  return pending
}

function useEcosystem() {
  const [manifest, setManifest] = useState(cached)
  function refresh() {
    if (endpoint && !device && !document.hidden) void manifestData().then(setManifest).catch(() => {})
  }
  useEffect(() => {
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [])
  return { manifest, refresh }
}

export function EcosystemBreadcrumbs({ pageLabel }: { pageLabel?: string }) {
  const { manifest } = useEcosystem()
  if (!manifest) return null
  const { brand, applications: { notes }, navigation } = manifest
  const items = []
  if (navigation?.showRoot !== false) items.push({ name: brand.name, url: brand.url, icon: brand.logo?.default })
  if (navigation?.showApplication !== false) items.push({ name: notes.name, url: notes.url })
  if (pageLabel) items.push({ name: pageLabel, url: '' })
  return (
    <nav className="eco-crumbs" aria-label="生态导航">
      <ol>{items.map((item, i) => (
        <li key={i}>
          {i > 0 && <span className="eco-sep" aria-hidden="true">{navigation?.separator ?? '/'}</span>}
          {i === items.length - 1 ? <span aria-current="page">{item.name}</span> :
            <a href={item.url}>
              {item.icon && safe(item.icon) && <img src={item.icon} alt="" width={15} height={15} />}
              <span>{item.name}</span>
            </a>}
        </li>
      ))}</ol>
    </nav>
  )
}

export function EcosystemSwitcher() {
  const { manifest, refresh } = useEcosystem()
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function dismiss(event: Event) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target))
        menu.current.open = false
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && menu.current?.open) {
        menu.current.open = false
        menu.current.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  if (!manifest || manifest.features?.appSwitcher === false || manifest.navigation?.showAppSwitcher === false) return null
  const apps = Object.values(manifest.applications)
    .filter(app => app && app.slug !== 'notes' && safe(app.url) && app.navigation?.showApplication !== false)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .slice(0, manifest.navigation?.maxVisibleItems ?? Infinity)
  if (!apps.length) return null

  return (
    <details
      ref={menu}
      className="eco-switcher"
      onToggle={(event) => {
        if (event.currentTarget.open) refresh()
      }}
    >
      <summary aria-label="切换应用" title="切换应用">
        <LayoutGrid size={17} aria-hidden="true" />
      </summary>
      <ul>
        {apps.map((app) => (
          <li key={app.slug}>
            <a href={app.url}>
              <span>
                <strong>{app.shortName || app.name}</strong>
                {app.description && <small>{app.description}</small>}
              </span>
              <span aria-hidden="true">↗</span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}
