// Optional regeneration from the web brand after `npm ci`. Xcode uses committed assets.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const root = new URL('./Backpiece/Assets.xcassets/', import.meta.url)
const svg = await readFile(new URL('../public/brand/favicon.svg', import.meta.url), 'utf8')
const tile = Buffer.from(svg.replace('20 20 120 120', '0 0 160 160'))

async function asset(path, contents) {
  const dir = new URL(path, root)
  await mkdir(dir, { recursive: true })
  await writeFile(new URL('Contents.json', dir),
    JSON.stringify({ ...contents, info: { author: 'xcode', version: 1 } }, null, 2) + '\n')
}

async function png(path, size) {
  const data = await sharp(tile, { density: 576 }).resize(size).removeAlpha().png().toBuffer()
  await writeFile(new URL(path, root), data)
}

await asset('', {})
await asset('AppIcon.appiconset/', {
  images: [{ idiom: 'universal', platform: 'ios', size: '1024x1024', filename: 'Backpiece.png' }],
})
await png('AppIcon.appiconset/Backpiece.png', 1024)
await asset('Ink.colorset/', {
  colors: [{ idiom: 'universal', color: { 'color-space': 'srgb', components: {
    red: '0x10', green: '0x10', blue: '0x10', alpha: '1.000',
  } } }],
})
const images = []
for (const n of [1, 2, 3]) {
  const filename = `Mark-${n}.png`
  images.push({ idiom: 'universal', scale: `${n}x`, filename })
  await asset('Mark.imageset/', { images })
  await png(`Mark.imageset/${filename}`, 104 * n)
}
