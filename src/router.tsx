import { base, localFiles } from './mode'
import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react'

export interface Location {
  pathname: string
  search: string
}

export function useLocation(): Location {
  const [location, setLocation] = useState<Location>(() => ({
    pathname: window.location.pathname.slice(base.length) || '/',
    search: window.location.search,
  }))

  useEffect(() => {
    const update = () =>
      setLocation({
        pathname: window.location.pathname.slice(base.length) || '/',
        search: window.location.search,
      })
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [])

  return location
}

export function navigate(to: string, options: { replace?: boolean; keepScroll?: boolean } = {}) {
  if (!base && /^\/share\//.test(to)) {
    window.location.assign(to)
    return
  }
  if (localFiles) {
    // WebView2 can only reload a URL that exists in the bundled site.
    const note = /^\/notes\/(\d+)$/.exec(to)
    if (note) to = '/index.html?note=' + note[1]
    to += '#local-files'
  }
  if (base) to = base + (to === '/' ? '' : to)
  if (options.replace) history.replaceState(null, '', to)
  else history.pushState(null, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
  if (!options.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
}

export function Link({
  to,
  onClick,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    if (rest.target && rest.target !== '_self') return
    event.preventDefault()
    navigate(to)
  }

  return (
    <a href={to} onClick={handle} {...rest}>
      {children}
    </a>
  )
}
