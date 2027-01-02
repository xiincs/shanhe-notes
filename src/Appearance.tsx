import { useEffect, useState, type CSSProperties } from 'react'
import { Ink } from './Ink'

const defaults = { size: 14, directorySize: 12, width: 840, family: 0, leading: 1.64, density: 0 }
const fonts = ['var(--sans)', 'var(--serif)', 'var(--mono)']
type Prefs = typeof defaults
export function useAppearance() {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    try {
      const p = JSON.parse(localStorage.getItem('shanhe:typography') || 'null')
      if (
        p &&
        p.size >= 13 &&
        p.size <= 24 &&
        fonts[p.family] &&
        [680, 840, 1040].includes(p.width) &&
        [1.45, 1.64, 1.85].includes(p.leading)
      )
        return {
          ...defaults,
          ...p,
          directorySize: Number.isInteger(p.directorySize) && p.directorySize >= 11 && p.directorySize <= 18
            ? p.directorySize
            : defaults.directorySize,
        }
    } catch {}
    return defaults
  })
  useEffect(() => {
    try {
      localStorage.setItem('shanhe:typography', JSON.stringify(prefs))
    } catch {}
  }, [prefs])
  const style = {
    '--text-size': prefs.size + 'px',
    '--directory-size': prefs.directorySize + 'px',
    '--measure': prefs.width + 'px',
    '--text-family': fonts[prefs.family],
    '--leading': prefs.leading,
  } as CSSProperties
  return { prefs, setPrefs, style }
}

export function Appearance({
  prefs: p,
  setPrefs,
  theme,
  toggleTheme,
  focus,
}: ReturnType<typeof useAppearance> & { theme: string; toggleTheme: () => void; focus: () => void }) {
  function fontSize(key: 'size' | 'directorySize', label: string, min: number, max: number) {
    const size = p[key]
    return (
      <div className="pref-row">
        <span>{label}</span>
        <div>
          <button
            aria-label={'减小' + label}
            disabled={size <= min}
            onClick={() => setPrefs({ ...p, [key]: size - 1 })}
          >
            A−
          </button>
          <output>{size}</output>
          <button
            aria-label={'增大' + label}
            disabled={size >= max}
            onClick={() => setPrefs({ ...p, [key]: size + 1 })}
          >
            A＋
          </button>
        </div>
      </div>
    )
  }

  function group(key: keyof Prefs, label: string, options: string[], values: number[]) {
    return (
      <div className="pref-row">
        <span>{label}</span>
        <div>
          {options.map((text, i) => (
            <button
              key={text}
              aria-pressed={p[key] === values[i]}
              onClick={() => setPrefs({ ...p, [key]: values[i] })}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="menu appearance" aria-label="排版设置">
      <header>
        <strong>阅读与书写</strong>
        <button onClick={() => setPrefs(defaults)}>恢复默认</button>
      </header>
      {fontSize('size', '字号', 13, 24)}
      {fontSize('directorySize', '目录字号', 11, 18)}
      {group('density', '布局', ['紧凑', '舒展'], [0, 1])}
      {group('family', '字体', ['黑体', '宋体', '等宽'], [0, 1, 2])}
      {group('width', '页宽', ['窄', '标准', '宽'], [680, 840, 1040])}
      {group('leading', '行距', ['小', '标准', '宽松'], [1.45, 1.64, 1.85])}
      <hr />
      <button className="action" onClick={toggleTheme}>
        <Ink name={theme === 'day' ? 'moon' : 'sun'} />
        {theme === 'day' ? '深色外观' : '浅色外观'}
      </button>
      <button className="action" onClick={focus}>
        <Ink name="focus" />
        专注阅读<kbd>F8</kbd>
      </button>
    </div>
  )
}
