import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const output = 'test-results'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
try {
  const page = await browser.newPage({
    timezoneId: 'America/Denver',
    deviceScaleFactor: Number(process.env.DPR || 1),
  })
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 500))
  })
  page.on('response', async (res) => {
    if (!res.ok()) console.error(res.status(), res.url())
  })
  const base = process.env.BASE_URL || 'http://localhost:3000'
  await page.goto(base)
  await page.locator('.artwork,.splash button').first().waitFor({ timeout: 60000 })
  if (await page.locator('.splash').count()) throw Error(await page.locator('.splash').innerText())
  for (const [name, width, height] of [
    ['desktop', 1440, 950],
    ['mobile', 390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    for (const route of process.argv.slice(2).length
      ? process.argv.slice(2)
      : [
          'feed',
          'flash',
          'discover',
          'post/work1',
          'profile/artist',
          'projects',
          'project/sleeve',
          'bank',
          'boards',
          'community',
          'messages',
          'settings',
        ]) {
      await page.goto(`${base}/#${route}`)
      await page.locator('.page-' + route.split('/')[0]).waitFor()
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(
          [...document.querySelectorAll('img')]
            .filter((i) => i.getBoundingClientRect().top < innerHeight)
            .map((i) => i.decode()),
        )
      })
      await page.waitForTimeout(330)
      await page.screenshot({ path: `${output}/${name}-${route.replace('/', '-')}.png` })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (overflow > 1) errors.push({ name, route, overflow })
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
