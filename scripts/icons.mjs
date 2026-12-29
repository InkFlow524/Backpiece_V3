import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
const font = await readFile('node_modules/@fontsource/unifrakturcook/files/unifrakturcook-latin-700-normal.woff2')
await page.setContent(
  `<style>@font-face{font-family:b;src:url(data:font/woff2;base64,${font.toString('base64')})}body{margin:0;background:#111;color:#f9f4ed;text-align:center;font:380px/512px b}svg{position:absolute;right:65px;top:74px;}</style>B<svg width="90" height="90"><path d="M45 0 Q45 45 90 45 Q45 45 45 90 Q45 45 0 45 Q45 45 45 0" fill="#ff6045"/></svg>`,
)
await page.evaluate(() => document.fonts.ready)
const icon = await page.screenshot()
for (const size of [192, 512]) await sharp(icon).resize(size).png().toFile(`public/icon-${size}.png`)
await browser.close()
