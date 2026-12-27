import { useEffect, useState } from 'react'
import { packaged } from './mode'

const host = packaged ? window.chrome?.webview : undefined

export default function WindowControls({ theme }: { theme: 'day' | 'night' }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    if (!host) return
    const receive = (e: MessageEvent) => {
      if (typeof e.data?.maximized === 'boolean') setMaximized(e.data.maximized)
    }
    host.addEventListener('message', receive)
    host.postMessage(theme)
    return () => host.removeEventListener('message', receive)
  }, [theme])
  if (!host) return null
  const actions = [
    ['minimize', '最小化', 'M3 8h10'],
    ['maximize', maximized ? '还原' : '最大化', maximized ? 'M5 5V2.5h8.5V11H11M2.5 5H11v8.5H2.5Z' : 'M3 3H13V13H3Z'],
    ['close', '关闭窗口', 'M3 3l10 10M3 13L13 3'],
  ] as const
  return (
    <div className="window-controls">
      {actions.map(([command, label, path]) => (
        <button key={command} aria-label={label} title={label} onClick={() => host.postMessage(command)}>
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.35"
            fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ))}
    </div>
  )
}
