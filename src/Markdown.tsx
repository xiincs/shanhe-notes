import { isWechatImage } from './wechatImage'
import { device } from './mode'
import { separateDetails } from './details'
import { highlightMarker, inlinePairs } from './inlineFormat'
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Copy, Link as LinkIcon } from './Ink'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import Formula from './Formula'
import rehypeSlug from 'rehype-slug'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { navigate } from './router'
import 'katex/dist/katex.min.css'
import './markdown.css'

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[]; data?: { hName: string; hProperties?: { open: boolean } } }

// Build only these two elements from paired Markdown nodes. Never pass raw
// HTML or user-supplied attributes to the browser.
function disclosures(this: { parse(text: string): unknown }) {
  return (tree: MdNode) => {
    if (!tree.children?.some(n => n.type === 'html' && n.value?.startsWith('<details'))) return
    const result: MdNode[] = []
    const stack: { at: number; open: boolean; label: string }[] = []
    for (const node of tree.children) {
      const html = node.type === 'html' ? node.value?.trim() : ''
      const header = html?.match(/^<details( open)?>\n<summary>(.*)<\/summary>$/)
      if (header) stack.push({ at: result.length, open: !!header[1], label: header[2] })
      if (html !== '</details>' || !stack.length) {
        result.push(node)
        continue
      }
      const { at, open, label } = stack.pop()!
      const title = (this.parse(label) as MdNode).children?.[0]
      const children = title?.type === 'paragraph' ? title.children : [{ type: 'text', value: label }]
      const content = result.splice(at)
      content[0] = { type: 'disclosureTitle', data: { hName: 'summary' }, children }
      result.push({ type: 'disclosure', data: { hName: 'details', hProperties: { open } }, children: content })
    }
    tree.children = result
  }
}

// Work on parsed inline nodes so emphasis and links survive inside a highlight.
// No raw HTML is enabled.
function inlineFormatting() {
  return (tree: MdNode) => {
    function visit(node: MdNode) {
      if (!node.children) return
      node.children.forEach(visit)
      // Markdown unescapes \(...), leaving these local links as plain text.
      if (node.type !== 'link' && node.type !== 'linkReference') {
        node.children = node.children.flatMap((child): MdNode[] => {
          if (child.type !== 'text' || !child.value?.includes('](#')) return [child]
          const result: MdNode[] = []
          let start = 0
          for (const m of child.value.matchAll(/(?<!!)\[([^\]\n]+)\]\((#[^\s)]+)\)/g)) {
            if (m.index > start) result.push({ type: 'text', value: child.value.slice(start, m.index) })
            result.push({ type: 'link', url: m[2], children: [{ type: 'text', value: m[1] }] })
            start = m.index + m[0].length
          }
          if (start < child.value.length) result.push({ type: 'text', value: child.value.slice(start) })
          return result
        })
      }
      const parts: MdNode[] = []
      const tokens: { at: number; token: string }[] = []
      for (const child of node.children) {
        const text = child.value ?? ''
        if (child.type === 'html' && (text === '<u>' || text === '</u>'))
          tokens.push({ at: parts.length, token: text })
        if (child.type !== 'text' || !text.includes('==')) {
          parts.push(child)
          continue
        }
        let offset = 0
        for (const match of text.matchAll(highlightMarker)) {
          if (match.index > offset) parts.push({ type: 'text', value: text.slice(offset, match.index) })
          tokens.push({ at: parts.length, token: '==' })
          parts.push({ type: 'text', value: '==' })
          offset = match.index + 2
        }
        if (offset < text.length) parts.push({ type: 'text', value: text.slice(offset) })
      }
      if (!tokens.length) return
      const pairs = new Map(inlinePairs(tokens).map(pair => [pair.from, pair]))
      function group(start: number, end: number): MdNode[] {
        const result: MdNode[] = []
        for (let i = start; i < end; i++) {
          const pair = pairs.get(i)
          if (!pair || pair.to === i + 1) result.push(parts[i])
          else {
            result.push({ type: 'inlineFormat', data: { hName: pair.tag }, children: group(i + 1, pair.to) })
            i = pair.to
          }
        }
        return result
      }
      node.children = group(0, parts.length)
    }
    visit(tree)
  }
}
function decodeAttribute(value: string) {
  const entities: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", '#39': "'" }
  return value.replace(/&(amp|quot|lt|gt|apos|#39);/g, (_, name) => entities[name])
}

const base64Image = /^data:image\/(?:svg\+xml|png|gif|jpe?g|webp|avif);base64,[a-z0-9+/]+={0,2}$/i

export function escapedImageSource(text: string) {
  const src = text.match(/^!\[\]\\\((data:[^)]+)\)$/i)?.[1]
  return src && base64Image.test(src) ? src : undefined
}

// Accept Typora's image syntax without enabling raw HTML. Discard every
// attribute except src, alt, title and a bounded numeric zoom percentage.
function typoraImages() {
  return (tree: MdNode, file: { value: unknown }) => {
    const source = String(file.value)
    function visit(node: MdNode) {
      if (node.type === 'paragraph' && node.children?.length === 1 && node.children[0].type === 'text') {
        const pos = (node as MdNode & { position?: { start: { offset: number }; end: { offset: number } } }).position
        const url = pos && escapedImageSource(source.slice(pos.start.offset, pos.end.offset))
        if (url) Object.assign(node.children[0], { type: 'image', url, alt: '' })
      }
      // Preserve the document path before Markdown URL encoding and local blob resolution.
      if (node.type === 'image' && node.url)
        Object.assign(node, { data: { hProperties: { 'data-origin': node.url } } })
      const html = node.type === 'html' && node.value?.trim()
      if (html && /^<img\s+[^>]*>$/i.test(html)) {
        const attrs = new Map(
          [...html.matchAll(/\s(src|alt|title|style)\s*=\s*(["'])(.*?)\2/gi)].map((m) => [m[1].toLowerCase(), decodeAttribute(m[3])]),
        )
        const zoom = Number(attrs.get('style')?.match(/(?:^|;)\s*zoom\s*:\s*(\d+(?:\.\d+)?)%/i)?.[1])
        const src = attrs.get('src')
        if (src)
          Object.assign(node, {
            type: 'image',
            url: src,
            title: attrs.get('title'),
            alt: attrs.get('alt') || '',
            data: { hProperties: { 'data-origin': src, 'data-zoom': zoom >= 5 && zoom <= 400 ? zoom : 100 } },
          })
        return
      }
      if (node.children) {
        node.children = node.children.flatMap((child): MdNode[] => {
          if (child.type !== 'text' || !child.value?.includes('**')) return [child]
          const parts: MdNode[] = []
          let start = 0
          for (const m of child.value.matchAll(
            /(?<![\\*])\*\*([^*\n]*\p{P})\*\*(?!\*)/gu,
          )) {
            parts.push(
              { type: 'text', value: child.value.slice(start, m.index) },
              { type: 'strong', children: [{ type: 'text', value: m[1] }] },
            )
            start = m.index! + m[0].length
          }
          return [...parts, { type: 'text', value: child.value.slice(start) }]
        })
        node.children.forEach(visit)
      }
    }
    visit(tree)
  }
}
// A fresh URL namespace prevents cached images leaking across document switches.
let imageRoot = ''
export function setDocumentImages(token: string) {
  imageRoot = 'https://images.shanhe.invalid/' + token + '/'
}

function pictureSource(src: string) {
  if (!imageRoot || !src || /^(?:[a-z][\w+.-]*:|[/\\]|#)/i.test(src)) return src
  const parts = src.split(/[?#]/, 1)[0].replaceAll('\\', '/').split('/')
  try {
    return imageRoot + parts.map(part => encodeURIComponent(decodeURIComponent(part))).join('/')
  } catch {
    return ''
  }
}

function Picture({ src, origin, alt, title, zoom }: {
  src?: string; origin: string; alt?: string; title?: string; zoom?: number
}) {
  const local = device && src?.startsWith('/media/')
  const [resolved, setResolved] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    if (!local || !src) return
    let active = true,
      url = ''
    import('./device')
      .then((lib) => lib.readMedia(src))
      .then((blob) => {
        if (!active) return
        if (blob) setResolved((url = URL.createObjectURL(blob)))
        else setFailed(true)
      })
      .catch(() => setFailed(true))
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [src, local])
  const metadata = { 'data-src': src ? origin || src : undefined, 'data-alt': alt, 'data-title': title, 'data-zoom': zoom || 100 }
  if (failed || !src) return <span {...metadata} className="image-missing">未找到图片 · {alt || src}</span>
  return (
    <img
      {...metadata}
      referrerPolicy={isWechatImage(src) ? 'no-referrer' : undefined}
      src={(local ? resolved : pictureSource(src)) || undefined}
      alt={alt || ''}
      style={{ zoom: (zoom || 100) / 100 }}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

const headingPrefix = 'notes-heading-'

type HastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function isBlankText(node: HastNode) {
  return node.type === 'text' && !(node.value ?? '').trim()
}

// A paragraph containing only an image becomes a figure with an optional
// caption taken from the image title or alt text.
function rehypeImageCaptions() {
  return (tree: HastNode) => {
    const visit = (node: HastNode) => {
      if (node.type === 'element' && node.tagName === 'p') {
        const meaningful = (node.children ?? []).filter((child) => !isBlankText(child))
        const content = meaningful.length === 1 ? meaningful[0] : undefined
        const image = content && content.type === 'element' && content.tagName === 'img' ? content : undefined
        if (image && content) {
          const properties = image.properties ?? {}
          const alt = typeof properties.alt === 'string' ? properties.alt.trim() : ''
          const title = typeof properties.title === 'string' ? properties.title.trim() : ''
          const caption = title || (/^image-\d+$/.test(alt) ? '' : alt)
          const children: HastNode[] = [content]
          if (caption) {
            children.push({
              type: 'element',
              tagName: 'figcaption',
              properties: {},
              children: [{ type: 'text', value: caption }],
            })
          }
          node.tagName = 'figure'
          node.properties = { className: ['md-figure'] }
          node.children = children
          return
        }
      }
      node.children?.forEach(visit)
    }
    visit(tree)
  }
}

let diagramId = 0

function codeText(node: HastNode): string {
  return node.value ?? node.children?.map(codeText).join('') ?? ''
}

function Diagram({ source }: { source: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const target = host.current!
    let cancelled = false
    async function draw() {
      const { default: mermaid } = await import('mermaid')
      if (cancelled) return
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: 'neutral',
        htmlLabels: false,
      })
      const { svg } = await mermaid.render('notesDiagram' + ++diagramId, source)
      if (!cancelled) target.innerHTML = svg
    }
    setFailed(false)
    target.replaceChildren()
    draw().catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => { cancelled = true }
  }, [source])

  return (
    <div className="md-diagram">
      <div ref={host} aria-label="Mermaid 图表" />
      {failed && <><small>无法绘制图表，请检查 Mermaid 语法</small><pre>{source}</pre></>}
    </div>
  )
}

function CodeBlock({ children, language }: { children: ReactNode; language?: string }) {
  const pre = useRef<HTMLPreElement>(null)
  const [result, setResult] = useState('')
  const reset = useRef<number>(undefined)

  useEffect(() => () => window.clearTimeout(reset.current), [])

  async function copy() {
    const text = pre.current?.textContent
    if (text === undefined) return
    try {
      await navigator.clipboard.writeText(text)
      setResult('已复制')
    } catch {
      setResult('复制失败')
    }
    window.clearTimeout(reset.current)
    reset.current = window.setTimeout(() => setResult(''), 1800)
  }

  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span>{language || '代码'}</span>
        <button type="button" onClick={copy} aria-label="复制代码">
          <Copy size={14} aria-hidden="true" />
          <span aria-live="polite">{result || '复制'}</span>
        </button>
      </div>
      <pre ref={pre} tabIndex={0} aria-label={language ? language + ' 代码' : '代码'}>
        {children}
      </pre>
    </div>
  )
}

function heading(Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') {
  return function Heading({ node: _node, id, children, ...props }: ComponentProps<'h2'> & { node?: unknown }) {
    return (
      <Tag id={id} {...props}>
        {children}
        {typeof id === 'string' && id.startsWith(headingPrefix) && (
          <a className="md-anchor" href={'#' + encodeURIComponent(id)} aria-label="链接到此标题">
            <LinkIcon size={14} aria-hidden="true" />
          </a>
        )}
      </Tag>
    )
  }
}

const components: Components = {
  h1: heading('h1'),
  h2: heading('h2'),
  h3: heading('h3'),
  h4: heading('h4'),
  h5: heading('h5'),
  h6: heading('h6'),
  code: ({ node, ...props }) => {
    const classes = node?.properties.className
    if (node && Array.isArray(classes) && classes.includes('math-inline'))
      return <Formula text={codeText(node)} />
    return <code {...props} />
  },
  img: ({ node, alt, src, title }) => (
    <Picture
      key={String(src)}
      origin={String(node?.properties['data-origin'] ?? '')}
      src={typeof src === 'string' ? src : ''}
      alt={alt}
      title={title}
      zoom={Number(node?.properties['data-zoom'])}
    />
  ),
  pre: ({ node, children }) => {
    const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code')
    const classes = code?.type === 'element' ? code.properties.className : undefined
    const language = Array.isArray(classes)
      ? classes
          .find((name): name is string => typeof name === 'string' && name.startsWith('language-'))
          ?.slice(9)
      : undefined
    if (language === 'math' && code?.type === 'element')
      return <Formula text={codeText(code)} display />
    if (language?.toLowerCase() === 'mermaid' && code?.type === 'element') {
      const source = codeText(code)
      return <Diagram source={source.trim()} />
    }
    return <CodeBlock language={language}>{children}</CodeBlock>
  },
  table: ({ node: _node, ...props }) => (
    <div className="md-table" role="region" aria-label="表格" tabIndex={0}>
      <table {...props} />
    </div>
  ),
}

function MarkdownView({
  body,
  preview = false,
  className = '',
  shareBase,
}: {
  body: string
  preview?: boolean
  className?: string
  shareBase?: string
}) {
  const merged = useMemo<Components>(
    () => ({
      ...components,
      a: ({ node: _node, href, children, ...props }) => {
        if (!shareBase && href?.startsWith('/') && !href.startsWith('//')) {
          return (
            <a
              href={href}
              {...props}
              onClick={(event) => {
                if (preview) {
                  event.preventDefault()
                  return
                }
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                  return
                event.preventDefault()
                navigate(href)
              }}
            >
              {children}
            </a>
          )
        }
        if (href?.startsWith('#')) {
          return (
            <a href={href} {...props}>
              {children}
            </a>
          )
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
          </a>
        )
      },
    }),
    [preview, shareBase],
  )

  return (
    <div
      className={
        'notes-markdown' + (preview ? ' notes-markdown--preview' : '') + (className ? ' ' + className : '')
      }
    >
      <Markdown
        components={merged}
        urlTransform={(url, key, node) => {
          if (key === 'src' && node.tagName === 'img') {
            if (base64Image.test(url)) return url
            if (shareBase && url.startsWith('/media/')) return shareBase + url
          }
          return defaultUrlTransform(url)
        }}
        remarkPlugins={[disclosures, typoraImages, remarkGfm, remarkMath, remarkBreaks, inlineFormatting]}
        remarkRehypeOptions={{
          footnoteLabel: '脚注',
          footnoteLabelProperties: {},
          footnoteBackLabel: (index) => '返回脚注 ' + (index + 1) + ' 的引用',
        }}
        rehypePlugins={[
          rehypeImageCaptions,
          [rehypeSlug, { prefix: headingPrefix }],
          [rehypeHighlight, { plainText: ['mermaid', 'Mermaid', 'math'] }],
        ]}
      >
        {separateDetails(body)}
      </Markdown>
    </div>
  )
}

export default memo(MarkdownView)
