import { readFileSync, writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'

const root = new URL('../public/', import.meta.url)
const mark = readFileSync(new URL('brand-mark.svg', root), 'utf8')
const icon = mark.replace('  <defs>', `  <rect width="64" height="64" rx="16" fill="white"/>
  <defs>`).replace('translate(32 31)', 'translate(32 32) scale(.88) translate(0 -1)')
writeFileSync(new URL('brand.svg', root), icon)
for (const width of [192, 512]) {
  const image = new Resvg(icon, { fitTo: { mode: 'width', value: width } })
  writeFileSync(new URL('notes-' + width + '.png', root), image.render().asPng())
}
