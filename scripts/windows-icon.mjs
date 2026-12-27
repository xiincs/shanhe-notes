import { readFileSync, writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'

const [output, origin = new URL('../public/brand.svg', import.meta.url), badge] = process.argv.slice(2)
const source = badge ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <g transform="scale(.84)">${readFileSync(origin, 'utf8')}</g>
  ${readFileSync(badge, 'utf8')}
</svg>` : readFileSync(origin)
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const directory = Buffer.alloc(6 + sizes.length * 16)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)

const images = []
let offset = directory.length
for (const [index, size] of sizes.entries()) {
  const png = new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng()
  const entry = 6 + index * 16
  // ICO represents a 256-pixel dimension with zero.
  directory[entry] = directory[entry + 1] = size % 256
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(png.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  images.push(png)
  offset += png.length
}
writeFileSync(output, Buffer.concat([directory, ...images]))
