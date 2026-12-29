/**
 * Bridge adapter smoke test with mocked webkit handler.
 * Run: BASE_URL=http://127.0.0.1:3418 node tests/platform-bridge.phone.mjs
 */
import { chromium } from 'playwright'

const base = process.env.BASE_URL || 'http://127.0.0.1:3418'
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const page = await (
  await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
).newPage()
const calls = []
page.on('pageerror', (e) => console.error('pageerror', e.message))

await page.addInitScript(() => {
  window.webkit = {
    messageHandlers: {
      backpiece: {
        postMessage(message) {
          window.__bridgeCalls = window.__bridgeCalls || []
          window.__bridgeCalls.push(message)
          if (message.action === 'calendar') return Promise.resolve({ ok: true })
          if (message.action === 'exportFile' && message.name?.endsWith('.ics'))
            return Promise.resolve({ ok: false, cancelled: true })
          return Promise.resolve({ ok: true })
        },
      },
    },
  }
})

await page.goto(`${base}/`)
await page.locator('.artwork,.splash button,.demo-pill').first().waitFor({ timeout: 60000 })
await page.evaluate(() => document.fonts.ready)
if (await page.locator('.demo-pill').isVisible()) {
  await page.locator('.demo-pill').click()
  await page.locator('.account-option').filter({ hasText: 'Artist' }).click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
} else {
  await page.click('.account-trigger').catch(() => {})
  const artist = page.getByRole('button', { name: /Artist/i })
  if (await artist.count()) await artist.click()
}

await page.goto(`${base}/#schedule`)
await page.locator('.sc-root').waitFor({ timeout: 15000 })
const add = page.getByRole('button', { name: /Add to Calendar/i }).first()
if (await add.count()) {
  await add.click()
  const calendar = await page.evaluate(() => window.__bridgeCalls?.find((c) => c.action === 'calendar'))
  if (!calendar?.start || !calendar?.end) throw Error('calendar bridge payload missing start/end')
  console.log('PASS: calendar bridge', calendar.title)
}

await page.goto(`${base}/#project/sleeve`)
await page.locator('.pj-root').waitFor({ timeout: 15000 })
await page.getByRole('button', { name: 'Images' }).click()
await page.locator('.pj-art button').first().click()
await page.locator('.pj-zoom').waitFor()
const hasZoom = await page.locator('dialog:has(.pj-zoom) .pj-zoom').count()
if (!hasZoom) throw Error('zoom modal missing .pj-zoom image')
console.log('PASS: project zoom keeps .pj-zoom in modal')

await browser.close()
console.log('PASS: platform bridge smoke')