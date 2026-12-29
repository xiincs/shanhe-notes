import { brand, home } from './config'
import { useEffect, useState } from 'react'
import { Ink } from './Ink'
import { EcosystemSwitcher } from './EcosystemNav'
import type { Theme } from './data'
import './download.css'

interface DownloadItem {
  id: string
  platform: string
  kind: string
  file: string
  url: string
  available: boolean
  size?: number
  sha256?: string
  builtAt?: string
}

const WINDOWS_SETUP = '/downloads/ShanheNotes-Setup-x64.exe'
const WINDOWS_PORTABLE = '/downloads/ShanheNotes-Windows-x64.zip'
const ANDROID_APK = '/downloads/ShanheNotes-Android.apk'

// A stable filename can still point to the previous package in a CDN cache.
function packageUrl(file: string, item?: DownloadItem) {
  const url = item?.url || '/downloads/' + file
  return item?.sha256 ? url + '?v=' + item.sha256 : url
}

function detectPlatform(): 'windows' | 'android' | 'other' {
  const agent = navigator.userAgent
  if (/Android/i.test(agent)) return 'android'
  if (/Windows/i.test(agent) || /Win/i.test(navigator.platform)) return 'windows'
  return 'other'
}

function formatSize(bytes?: number) {
  if (!bytes) return ''
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(bytes / 1024)) + ' KB'
}

function formatDay(iso?: string) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`
}

function PlatformIcon({ platform }: { platform: 'windows' | 'android' | 'web' }) {
  if (platform === 'windows')
    return (
      <svg viewBox="0 0 24 24" width="25" height="25" fill="currentColor" aria-hidden="true">
        <path d="M3 4.6 10.7 3.5v7.8H3zM11.8 3.3 21 2v9.3h-9.2zM3 12.7h7.7v7.8L3 19.4zM11.8 12.7H21V22l-9.2-1.3z" />
      </svg>
    )
  if (platform === 'android')
    return (
      <svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5.5 10.5h13v7.2a1.8 1.8 0 0 1-1.8 1.8H7.3a1.8 1.8 0 0 1-1.8-1.8zM5.5 10.5a6.5 6.5 0 0 1 13 0M8 10.5V19m8-8.5V19M8.3 6.8 7 4.7m8.7 2.1L17 4.7M9.8 8.4h.1m4.2 0h.1" />
      </svg>
    )
  return <Ink name="globe" size={24} />
}

function DownloadRow({
  file,
  title,
  recommended,
  description,
  item,
}: {
  file: string
  title: string
  recommended?: boolean
  description: string
  item?: DownloadItem
}) {
  const missing = item?.available === false
  const meta = item ? [formatSize(item.size), formatDay(item.builtAt)].filter(Boolean).join(' · ') : ''
  const url = packageUrl(file, item)
  return (
    <div className="dl-row">
      <div className="dl-row-copy">
        <strong>
          {title}
          {recommended && <em>推荐</em>}
        </strong>
        <small>{description}</small>
        <span className="dl-meta">
          <code>{file}</code>
          {meta && <span> · {meta}</span>}
        </span>
      </div>
      {missing ? (
        <span className="dl-btn dl-btn--muted" aria-disabled="true">
          暂未发布
        </span>
      ) : (
        <a className="dl-btn" href={url} download={file} aria-label={`下载 ${title}（${file}）`}>
          <Ink name="download" size={15} />
          下载
        </a>
      )}
    </div>
  )
}

function HeroButton({
  id,
  file,
  label,
  primary,
  item,
}: {
  id: string
  file: string
  label: string
  primary: boolean
  item?: DownloadItem
}) {
  const missing = item?.available === false
  const url = packageUrl(file, item)
  const className = 'dl-btn dl-btn--large' + (primary ? '' : ' dl-btn--ghost')
  if (missing)
    return (
      <span className={className + ' dl-btn--muted'} aria-disabled="true">
        {label} · 准备中
      </span>
    )
  return (
    <a className={className} href={url} download={file} data-download={id}>
      <Ink name="download" size={17} />
      {label}
    </a>
  )
}

export default function DownloadPage({
  theme,
  toggleTheme,
}: {
  theme: Theme
  toggleTheme: () => void
}) {
  const [items, setItems] = useState<DownloadItem[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  const platform = detectPlatform()

  useEffect(() => {
    const previous = document.title
    document.title = '下载客户端 · ' + brand
    return () => {
      document.title = previous
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    fetch('/api/v1/downloads', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('下载列表读取失败'))))
      .then((data: { items?: DownloadItem[] }) => {
        if (Array.isArray(data.items)) setItems(data.items)
        else setFailed(true)
      })
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setFailed(true)
      })
    return () => controller.abort()
  }, [tick])

  const itemOf = (id: string) => items?.find((item) => item.id === id)
  const setup = itemOf('windows-setup')
  const apk = itemOf('android')
  const checksums = (items ?? []).filter((item) => item.available && item.sha256)
  const noneAvailable = items !== null && items.every((item) => !item.available)
  const windowsFirst = platform !== 'android'

  return (
    <div className="download-page">
      <header className="dl-top">
        <div className="dl-wrap dl-top-inner">
          <a className="dl-brand" href="/" aria-label={'返回' + brand}>
            <img src="/brand-mark.svg" alt="" width={26} height={26} />
            <span className="dl-wordmark" aria-hidden="true" />
          </a>
          <nav className="dl-top-nav" aria-label="站内导航">
            <a className="dl-top-link" href="/">
              在线笔记库
            </a>
            <a className="dl-top-link" href="/local">
              本机笔记库
            </a>
            <button
              type="button"
              className="dl-icon"
              aria-label={theme === 'day' ? '切换到夜间' : '切换到日间'}
              title={theme === 'day' ? '切换到夜间' : '切换到日间'}
              onClick={toggleTheme}
            >
              <Ink name={theme === 'day' ? 'moon' : 'sun'} size={17} />
            </button>
            <EcosystemSwitcher />
          </nav>
        </div>
      </header>

      <main className="dl-main">
        <section className="dl-wrap dl-hero" aria-labelledby="dl-title">
          <div className="dl-hero-copy">
            <p className="dl-eyebrow">{brand}</p>
            <h1 id="dl-title">
              把山河，
              <br />
              带回桌面。
            </h1>
            <p className="dl-lead">
              Windows 与 Android 客户端。离线书写，联网同步，与网页版共用同一个站长笔记库。
            </p>
            <div className="dl-hero-actions">
              {windowsFirst ? (
                <>
                  <HeroButton
                    id="windows-setup"
                    file="ShanheNotes-Setup-x64.exe"
                    label="下载 Windows 版"
                    primary
                    item={setup}
                  />
                  <HeroButton id="android" file="ShanheNotes-Android.apk" label="下载 Android 版" primary={false} item={apk} />
                </>
              ) : (
                <>
                  <HeroButton id="android" file="ShanheNotes-Android.apk" label="下载 Android 版" primary item={apk} />
                  <HeroButton
                    id="windows-setup"
                    file="ShanheNotes-Setup-x64.exe"
                    label="下载 Windows 版"
                    primary={false}
                    item={setup}
                  />
                </>
              )}
            </div>
            <p className="dl-hero-alt">
              也可以直接使用 <a href="/">在线笔记库</a>，或打开 <a href="/local">本机笔记库</a>。
            </p>
          </div>
          <figure className="dl-hero-art">
            <img src="/hero.webp" alt="山间亭台与摊开的书页" width={1250} height={833} />
            <figcaption>
              <img src="/brand-mark.svg" alt="" width={28} height={28} />
              <span>
                山河笔记
                <small>桌面 · 离线 · 同步</small>
              </span>
            </figcaption>
          </figure>
        </section>

        <section className="dl-wrap dl-section" id="platforms" aria-labelledby="dl-platforms-title">
          <header className="dl-section-head">
            <p className="dl-kicker">下载</p>
            <h2 id="dl-platforms-title">选择你的平台</h2>
            <p>同一个账号，同一片笔记库。安装后可先在本机离线书写，需要时再连接站长账号同步。</p>
          </header>
          {failed && (
            <p className="dl-alert" role="status">
              无法读取安装包信息，下载链接可能暂时不可用。
              <button type="button" onClick={() => setTick((value) => value + 1)}>
                重试
              </button>
            </p>
          )}
          {noneAvailable && (
            <p className="dl-alert" role="status">
              客户端安装包尚未发布，可以先使用网页版或本机笔记库。
            </p>
          )}
          <div className="dl-grid">
            <article className="dl-card">
              <header className="dl-card-head">
                <span className="dl-card-icon">
                  <PlatformIcon platform="windows" />
                </span>
                <div>
                  <h3>Windows</h3>
                  <p>Windows 10 / 11 · x64</p>
                </div>
                {platform === 'windows' && <span className="dl-current">当前设备</span>}
              </header>
              <DownloadRow
                file="ShanheNotes-Setup-x64.exe"
                title="安装版"
                recommended
                description="自动添加到开始菜单，关联 .md 打开方式，并加入右键「用山河笔记打开」。卸载时保留个人笔记。"
                item={setup}
              />
              <DownloadRow
                file="ShanheNotes-Windows-x64.zip"
                title="便携版"
                description="解压即用，不注册文件关联。适合放在 U 盘或临时使用。"
                item={itemOf('windows-portable')}
              />
              <p className="dl-card-note">
                需要 Microsoft Edge WebView2 运行时（Windows 11 通常已内置）。首次运行如遇 SmartScreen
                提示，请确认文件来自本站。
              </p>
            </article>

            <article className="dl-card">
              <header className="dl-card-head">
                <span className="dl-card-icon">
                  <PlatformIcon platform="android" />
                </span>
                <div>
                  <h3>Android</h3>
                  <p>Android 8.0 及以上</p>
                </div>
                {platform === 'android' && <span className="dl-current">当前设备</span>}
              </header>
              <DownloadRow
                file="ShanheNotes-Android.apk"
                title="APK 安装包"
                description="手机与平板通用。通过 HTTPS 与笔记服务同步，离线时改动会在本机排队。"
                item={apk}
              />
              <p className="dl-card-note">
                首次安装需在系统设置中允许浏览器安装未知来源应用。需要较新的系统 WebView。
              </p>
            </article>

            <article className="dl-card dl-card--web">
              <header className="dl-card-head">
                <span className="dl-card-icon">
                  <PlatformIcon platform="web" />
                </span>
                <div>
                  <h3>网页版</h3>
                  <p>无需安装，打开浏览器就能写</p>
                </div>
              </header>
              <div className="dl-web-links">
                <a href="/">
                  <span>
                    <strong>在线笔记库</strong>
                    <small>连接笔记服务，站长账号可在浏览器间同步。</small>
                  </span>
                  <Ink name="right" size={14} />
                </a>
                <a href="/local">
                  <span>
                    <strong>本机笔记库</strong>
                    <small>保存在当前浏览器，首次加载后可离线启动。</small>
                  </span>
                  <Ink name="right" size={14} />
                </a>
              </div>
              <p className="dl-card-note">
                在 Edge 或 Chrome 的菜单中选择「安装{brand}」，可以把网页版固定为独立窗口应用。
              </p>
            </article>
          </div>
          {checksums.length > 0 && (
            <details className="dl-checksum">
              <summary>查看安装包校验值（SHA-256）</summary>
              <dl>
                {checksums.map((item) => (
                  <div key={item.id}>
                    <dt>{item.file}</dt>
                    <dd>
                      <code>{item.sha256}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </section>

        <section className="dl-wrap dl-section" aria-labelledby="dl-steps-title">
          <header className="dl-section-head">
            <p className="dl-kicker">开始使用</p>
            <h2 id="dl-steps-title">三步，把笔记带到每台设备</h2>
          </header>
          <ol className="dl-steps">
            <li>
              <span className="dl-step-no">01</span>
              <h3>下载并安装</h3>
              <p>选择对应平台的安装包。Android 手机首次安装时，按系统提示允许安装未知来源应用。</p>
            </li>
            <li>
              <span className="dl-step-no">02</span>
              <h3>先写进本机库</h3>
              <p>客户端默认使用本机笔记库，笔记保存在这台设备上，断网也能继续书写。打开侧栏底部的账号菜单可切换笔记库。</p>
            </li>
            <li>
              <span className="dl-step-no">03</span>
              <h3>连接站长账号</h3>
              <p>
                在账号菜单选择「登录站长账号」，在系统浏览器完成统一登录，把一次性授权码粘贴回应用并点「连接」。每台设备单独授权，有效期
                90 天。
              </p>
            </li>
          </ol>
        </section>

        <section className="dl-wrap dl-section dl-details" aria-label="数据与系统要求">
          <div>
            <h2>笔记保存在哪里</h2>
            <ul>
              <li>
                <strong>在线笔记库</strong>：保存在笔记服务中，登录同一站长账号的浏览器与客户端可以同步。
              </li>
              <li>
                <strong>本机笔记库</strong>：保存在当前设备或浏览器中，可离线编辑，各设备之间彼此独立。
              </li>
              <li>
                <strong>备份</strong>：清除浏览器或应用数据、卸载前，请在「文件」菜单导出笔记库。
              </li>
            </ul>
          </div>
          <div>
            <h2>系统要求</h2>
            <ul>
              <li>
                <strong>Windows</strong>：Windows 10 / 11 x64，需 Microsoft Edge WebView2 运行时。
              </li>
              <li>
                <strong>Android</strong>：Android 8.0（API 26）及以上，较新的系统 WebView。
              </li>
              <li>
                <strong>网页版</strong>：最新版 Edge / Chrome；本机笔记库首次在线加载后可离线启动。
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="dl-foot">
        <div className="dl-wrap dl-foot-inner">
          <span>{brand}</span>
          <nav aria-label="页脚导航">
            <a href="/">在线笔记库</a>
            <a href="/local">本机笔记库</a>
            {home && <a href={home}>主页</a>}
          </nav>
        </div>
      </footer>
    </div>
  )
}
