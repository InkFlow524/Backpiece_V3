import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const output = 'test-results'
await mkdir(output, { recursive: true })
const base = process.env.BASE_URL || 'http://localhost:3000'
const recording = !!process.env.RECORD
const size = { width: 1360, height: 900 }
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const context = await browser.newContext({
  viewport: size,
  timezoneId: 'America/Denver',
  recordVideo: recording ? { dir: output, size } : undefined,
})
const page = await context.newPage()
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (!r.ok() && r.status() !== 304) errors.push(`${r.status()}: ${r.url()}`)
})
const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
const modal = page.locator('dialog')
const pause = async (ms = 900) => page.waitForTimeout(recording ? ms : 100)
async function click(locator) {
  await locator.scrollIntoViewIfNeeded()
  await locator.hover()
  await pause(370)
  await locator.click()
  await pause(660)
}
async function capture(name) {
  await page.screenshot({ path: `${output}/${name}.png` })
  await pause()
}
try {
  await page.goto(base)
  await page.locator('.artwork').first().waitFor({ timeout: 60000 })
  await page.evaluate(() => document.fonts.ready)
  await pause(1200)
  await click(button('Flash'))
  await click(button('Night Watch'))
  await page.getByRole('heading', { name: 'Night Watch' }).waitFor()
  await capture('discovery')
  await click(button('Claim flash'))
  await page.locator('textarea[name=description]').fill('Upper back, about six inches across.')
  await capture('deposit')
  await click(page.getByRole('button', { name: /test deposit & claim/i }))
  await page.locator('.pj-status', { hasText: 'Active' }).waitFor()
  await click(button('Book appointment'))
  await modal.locator('textarea').fill('Placement, stencil and first sitting')
  await pause()
  await click(button('Book appointment', modal))
  await page.locator('.pj-appointment').first().waitFor()
  await capture('booked')
  await click(page.locator('.pj-nav').getByText('Hour Bank', { exact: true }))
  await click(button('Buy hours'))
  await click(button('Buy hours', modal))
  await page.getByText('Hours purchased', { exact: true }).first().waitFor()
  await capture('prepaid')
  const projectRoute = page.url()
  await click(page.locator('.account-trigger'))
  await click(modal.locator('button.account-option').filter({ hasText: 'Artist' }))
  await page.locator('.account-trigger').filter({ hasText: 'Ren Ito' }).waitFor()
  await click(button('Projects', page.locator('.sidebar')))
  await click(page.locator('.pj-root').getByText('Night Watch', { exact: true }).first())
  assert.equal(page.url(), projectRoute)
  await click(button('Record session'))
  await modal.locator('textarea').fill('Linework and shading finished. Healed check in six weeks.')
  assert.equal(await modal.locator('input[name=used]').inputValue(), '120')
  await capture('session')
  await click(button('Save session & update bank', modal))
  await page.getByText('Session 1 · 2h', { exact: true }).waitFor()
  await click(page.locator('.pj-nav').getByText('Hour Bank', { exact: true }))
  await page.locator('.pj-metrics').getByText('0m', { exact: true }).waitFor()
  await capture('ledger')
  await click(button('Complete project'))
  await click(button('Complete project', modal))
  await page.locator('.pj-status', { hasText: 'Completed' }).waitFor()
  await click(page.locator('.pj-nav').getByText('Overview', { exact: true }))
  await capture('completed')
  await pause(1100)
  await page.reload()
  await page.locator('.pj-status', { hasText: 'Completed' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: discovery → claim → test deposit → appointment → Hour Bank purchase → artist session and deduction → completion → reload',
  )
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` })
  console.error(await page.locator('body').innerText(), errors)
  throw error
} finally {
  await context.close()
  await browser.close()
}
if (recording) {
  const path = await page.video().path()
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    path,
    '-an',
    '-c:v',
    'libx264',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    `${output}/backpiece-journey.mp4`,
  ])
}
