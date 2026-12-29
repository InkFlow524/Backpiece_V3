import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const base = process.env.BASE_URL || 'http://localhost:3300'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname))
const suffix = crypto.randomUUID().slice(0, 8)
const password = crypto.randomUUID()
const out = 'test-results'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const errors = []
const button = (p, name) => p.getByRole('button', { name, exact: true })
async function phone() {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    timezoneId: 'America/Denver',
  })
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (!r.ok() && r.status() !== 304) errors.push(`${r.status()}: ${r.url()}`)
  })
  await page.goto(base)
  await page.locator('.demo-pill').waitFor({ timeout: 40000 })
  return page
}
async function register(role, name) {
  const p = await phone()
  await p.locator('.demo-pill').click()
  await button(p, 'Create account').click()
  const form = p.locator('dialog form')
  await form.locator('select[name=role]').selectOption(role)
  const handle = `${role}_${suffix}`
  for (const [key, value] of Object.entries({
    name,
    handle,
    email: `${handle}@example.invalid`,
    password,
    location: 'Denver, CO',
  }))
    await form.locator(`input[name=${key}]`).fill(value)
  await form.locator('input[type=checkbox]').check()
  await button(form, 'Create account').click()
  await form.waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.demo-pill').count(), 0)
  return p
}
async function navigate(page, path) {
  await page.goto(`${base}/#${path}`)
  await page.locator('.page-' + path.split('/')[0]).waitFor()
}
async function snapshot(p, name) {
  await p.waitForTimeout(350)
  await p.screenshot({ path: `${out}/phone-${name}.png` })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (overflow > 1) errors.push({ name, overflow })
}
try {
  const artist = await register('artist', 'Eli Stone')
  const collector = await register('collector', 'Lane North')
  await button(artist, 'Create').click()
  await artist.locator('input[type=file]').setInputFiles('public/art/iris.webp')
  await artist.locator('.upload.filled img').waitFor()
  for (const [key, value] of Object.entries({
    title: `Wild iris ${suffix}`,
    style: 'Watercolor',
    placement: 'Shoulder',
  }))
    await artist.locator(`input[name=${key}]`).fill(value)
  await artist.getByRole('checkbox').check()
  await button(artist, 'Publish post').click()
  await artist.locator('.detail-photo img').waitFor()
  await artist.reload()
  await artist.locator('.detail-photo img').evaluate((i) => i.decode())
  await collector.reload()
  await button(collector, `Wild iris ${suffix}`).click()
  await button(collector.locator('.detail'), 'Follow').click()
  await button(collector, 'Following').waitFor()
  await button(collector, 'Like').click()
  await button(collector, 'Unlike').waitFor()
  await button(collector, 'Save to board').click()
  await collector.locator('dialog input[name=name]').fill('Denver collection')
  await button(collector, 'Create board').click()
  await collector.locator('dialog').waitFor({ state: 'hidden' })
  await button(collector, 'Message').click()
  await collector.getByPlaceholder('Write a message…').fill(`Love this iris! ${suffix}`)
  await button(collector, 'Send message').click()
  await collector.locator('.bubble').waitFor()
  await artist.reload()
  await artist.locator('.detail').waitFor()
  await button(artist, 'Messages').click()
  await artist.locator('.chatlink').filter({ hasText: suffix }).click()
  await artist.locator('.bubble').filter({ hasText: suffix }).waitFor()
  await navigate(collector, 'boards')
  await collector.getByText('Denver collection').waitFor()
  await snapshot(collector, 'saved')
  await navigate(artist, 'boards')
  await artist.getByText('No boards yet.').waitFor()
  const demo = await phone()
  await demo.locator('.demo-pill').click()
  await demo.locator('.account-option').filter({ hasText: 'Artist' }).click()
  await demo.locator('dialog').waitFor({ state: 'hidden' })
  for (const path of [
    'workspace',
    'workspace/clients',
    'workspace/waitlist',
    'analytics',
    'assistant',
    'schedule',
    'create',
    'studios',
    'studio/studio',
    'projects',
    'project/sleeve',
    'profile/artist',
  ]) {
    await navigate(demo, path)
    await snapshot(demo, path.replace('/', '-'))
    if (path === 'assistant') {
      await button(demo, 'Draft a reminder for my next appointment.').click()
      await button(demo, 'Approve & send').waitFor()
      await snapshot(demo, 'draft')
      await button(demo, 'Approve & send').click()
      await demo.getByText(/Sent at/).waitFor()
    }
  }
  await demo.locator('.demo-pill').click()
  await demo.locator('.account-option').filter({ hasText: 'Studio owner' }).click()
  await demo.locator('.page-workspace').waitFor()
  await snapshot(demo, 'studio')
  await navigate(demo, 'schedule')
  await snapshot(demo, 'studio-schedule')
  assert.deepEqual(errors, [])
  console.log(
    'PASS: signed-in mobile upload and reload, separate registered collector follow/like/board, message receipt, private boards, business assistant approval, artist and studio phone layouts.',
  )
} catch (error) {
  for (const [i, c] of browser.contexts().entries()) {
    const p = c.pages()[0]
    await p.screenshot({ path: `${out}/phone-failure-${i}.png` })
    console.error(
      i,
      await p
        .locator('body')
        .innerText()
        .then((s) => s.slice(-600)),
    )
  }
  console.error(errors)
  throw error
} finally {
  await browser.close()
}
