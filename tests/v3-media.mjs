/**
 * Capture v3 finance + session checkout proof for evaluation store.
 * Requires Chrome and a running dev server (BASE_URL).
 */
import { chromium } from 'playwright'
import { mkdir, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const base = process.env.BASE_URL || 'http://127.0.0.1:3001'
const storeMedia =
  process.env.V3_MEDIA_DIR ||
  '/cursor/stores/bc-5ae9f778-a7c7-4cd5-a708-04a65dcddbac/media'
const tmp = join('/workspace', 'test-results', 'v3-media')
await mkdir(tmp, { recursive: true })
await mkdir(storeMedia, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  timezoneId: 'America/Denver',
  recordVideo: { dir: tmp, size: { width: 1360, height: 900 } },
})
const page = await context.newPage()
page.setDefaultTimeout(45000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (!r.ok() && r.status() !== 304 && r.url().includes('/api'))
    errors.push(`${r.status()} ${r.url()}`)
})

const pause = (ms = 700) => page.waitForTimeout(ms)
async function click(loc) {
  await loc.scrollIntoViewIfNeeded()
  await loc.click()
  await pause(500)
}

try {
  await page.goto(base)
  await page.locator('.artwork,.splash button').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  await pause(1000)

  await click(page.locator('.account-trigger'))
  await click(page.getByRole('button', { name: /Artist/i }))
  await page.locator('.account-trigger').filter({ hasText: 'Ren Ito' }).waitFor()

  await page.goto(`${base}/#finance`)
  await page.locator('.page-finance').waitFor()
  await pause(1200)
  await page.screenshot({ path: join(tmp, 'finance.png'), fullPage: false })
  await copyFile(join(tmp, 'finance.png'), join(storeMedia, 'v3-finance.png'))

  await page.goto(`${base}/#projects`)
  await page.locator('.page-projects').waitFor()
  const projectLink = page.locator('.pj-root a, .pj-root button').filter({ hasText: /Lunar|Mountain|Undertow|Night/i }).first()
  await projectLink.waitFor()
  await click(projectLink)
  await click(page.getByRole('button', { name: /Record session/i }))
  const dialog = page.locator('dialog')
  await dialog.locator('textarea').fill('Evaluation checkout · linework session.')
  const applyPay = dialog.getByRole('button', { name: /Apply full payment/i })
  if (await applyPay.count()) await click(applyPay)
  await dialog.locator('select[name=method]').selectOption('cash')
  await pause(1200)
  await click(dialog.getByRole('button', { name: /Save session & update bank/i }))
  await dialog.waitFor({ state: 'hidden', timeout: 15000 })
  await page.getByText(/Session \d+/i).first().waitFor({ timeout: 15000 })
  await pause(2500)

  if (errors.length) throw Error(errors.join('\n'))
  console.log('PASS: v3 finance screenshot and checkout recording')
} catch (e) {
  await page.screenshot({ path: join(tmp, 'failure.png'), fullPage: true })
  throw e
} finally {
  const video = page.video()
  await context.close()
  await browser.close()
  if (video) {
    const raw = await video.path()
    const out = join(storeMedia, 'v3-checkout.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-y',
        '-i',
        raw,
        '-an',
        '-c:v',
        'libx264',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        out,
      ],
      { stdio: 'inherit' },
    )
  }
}