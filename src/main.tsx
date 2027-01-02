import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/jetbrains-mono'
import './style.css'
import App from './App'
import './library.css'
import './workspace.css'

const root = createRoot(document.getElementById('root')!)
root.render(<App />)
import './motion.css'

import './reading.css'
import './phone.css'
import './polish.css'

if (import.meta.env.PROD && import.meta.env.MODE !== 'device' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      console.warn('离线启动暂不可用')
    })
  })
}
