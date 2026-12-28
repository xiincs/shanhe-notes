import { Loading } from './Loading'
import { deviceSession } from './device'
import { device, localFiles, packaged } from './mode'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useFetch, useTheme, type Session } from './data'
import { AppContext } from './app-context'
import Desk from './Desk'
import WindowControls from './WindowControls'
import SearchDialog from './SearchDialog'

const DownloadPage = lazy(() => import('./Download'))
const SharedNote = lazy(() => import('./SharedNote'))

export default function App() {
  const [theme, toggleTheme] = useTheme()
  const [search, setSearch] = useState(false)
  const downloadRoute = /^\/download\/?$/.test(location.pathname)
  const shareRoute = !device && /^\/share\/([^/]+)\/?$/.exec(location.pathname)
  // Show the desktop library while the cloud profile refreshes.
  const desktopLibrary = packaged && window.chrome?.webview && !localFiles
  const me = useFetch<Session>(downloadRoute || shareRoute ? null : '/api/v1/me', desktopLibrary ? deviceSession : undefined)
  useEffect(() => {
    if (downloadRoute || shareRoute) {
      document.getElementById('boot')?.remove()
      return
    }
    if (!me.data && !me.error) return
    document.getElementById('boot')?.remove()
    if (!packaged) return
    // Invisible WebViews can throttle animation frames. Let the native host
    // reveal the committed workspace without waiting for a browser animation.
    window.chrome?.webview?.postMessage('painted')
    window.ShanheFiles?.painted?.()
  }, [downloadRoute, !!me.data, !!me.error])
  useEffect(() => {
    if (downloadRoute || shareRoute) return
    const key = (e: KeyboardEvent) => {
      if (
        !e.shiftKey &&
        !e.isComposing &&
        !document.querySelector('.dialog') &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        setSearch((v) => !v)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [downloadRoute])
  if (shareRoute) return (
    <Suspense fallback={<div className="gate-error"><Loading>正在打开分享</Loading></div>}>
      <SharedNote token={shareRoute[1]} theme={theme} toggleTheme={toggleTheme} />
    </Suspense>
  )
  if (downloadRoute)
    return (
      <Suspense
        fallback={
          <div className="gate-error">
            <Loading>正在打开下载页</Loading>
          </div>
        }
      >
        <DownloadPage theme={theme} toggleTheme={toggleTheme} />
      </Suspense>
    )
  if (me.error && !me.data)
    return (
      <div className="gate-error">
        <WindowControls theme={theme} />
        <h1>山河笔记</h1>
        <p>{device ? '无法访问本机存储，请检查剩余空间及存储权限。' : '暂时无法连接笔记服务。'}</p>
        <button className="primary" onClick={me.reload}>
          重新连接
        </button>
        {!packaged && <a href={device ? '/' : '/local'}>{device ? '返回在线笔记库' : '打开本机笔记库'}</a>}
        {!packaged && <a href="/download">下载客户端</a>}
      </div>
    )
  return (
    <AppContext.Provider
      value={{ session: me.data, refreshSession: me.reload, openSearch: () => setSearch(true) }}
    >
      <WindowControls theme={theme} />
      {!me.data && !document.getElementById('boot') && (
        <div className="gate-error"><Loading>正在连接笔记库</Loading></div>
      )}
      {me.data && <Desk key={String(me.data.owner)} theme={theme} toggleTheme={toggleTheme} />}
      <SearchDialog open={search} onClose={() => setSearch(false)} />
    </AppContext.Provider>
  )
}
