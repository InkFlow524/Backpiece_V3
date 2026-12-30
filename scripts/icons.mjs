import sharp from 'sharp'
import { readFile, writeFile } from 'node:fs/promises'

const wordmark = await readFile('public/brand/wordmark.svg', 'utf8')
const initial = wordmark.match(/<path id="B"[^>]*\/>/)?.[0]
if (!initial) throw Error('Missing Backpiece initial in wordmark.svg')

// Keep the initial and spark inside the 40%-radius safe zone of any launcher mask.
const icon = (box) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">
  <title>Backpiece</title>
  <rect width="160" height="160" fill="#101010"/>
  <g transform="translate(35 29) scale(.94)" fill="#f6f4ef" fill-rule="evenodd">
    ${initial}
  </g>
  <path fill="#ff6248" d="M120 33Q121 42 130 43Q121 44 120 53Q119 44 110 43Q119 42 120 33Z"/>
</svg>
`
// Browser tabs have no launcher mask, so the same B can fill more of the tile.
await writeFile('public/brand/favicon.svg', icon('20 20 120 120'))
const tile = Buffer.from(icon('0 0 160 160'))
for (const size of [180, 192, 512]) {
  const file = size === 180 ? 'brand/apple-touch-icon.png' : `icon-${size}.png`
  await sharp(tile, { density: 576 }).resize(size).removeAlpha().png().toFile(`public/${file}`)
}
