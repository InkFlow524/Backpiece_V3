// Browser matrix: Demo → Artist (visible) → Menu → Finance; refresh/relaunch + open poll.
// BASE_URL=http://127.0.0.1:3300 node tests/demo-artist-finance-matrix.mjs
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, devices } from 'playwright'

const base = process.env.BASE_URL || 'http://127.0.0.1:3300'
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname))
const out = 'test-results/demo-artist-finance'
await mkdir(out, { recursive: true })

async function scenario(deviceName, label) {
  const symptoms = []
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
  const profile = devices[deviceName]
  const context = await browser.newContext({
    ...profile,
    baseURL: base,
    timezoneId: 'America/Denver',
    extraHTTPHeaders: { 'X-Backpiece': '1', 'X-Real-Ip': crypto.randomUUID() },
  })
  context.setDefaultTimeout(20000)
  const uiErrors = []
  const badResponses = []

  async function track(page) {
    page.on('pageerror', (e) => uiErrors.push(e.message))
    page.on('response', (r) => {
      if (r.url().includes('/api') && r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`)
    })
  }

  async function waitShell(page) {
    await page.goto('/')
    await page.locator('main.splash, main .content').first().waitFor({ timeout: 90000 })
    if (await page.locator('main.splash').isVisible()) {
      await page.getByRole('button', { name: 'Reconnect' }).waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {})
      await page.locator('main.splash .muted, main .content').first().waitFor({ timeout: 60000 })
    }
  }

  async function openAccount(page) {
    const pill = page.locator('.demo-pill.mobile')
    if (await pill.isVisible()) return pill.click()
    const sidebar = page.locator('.sidebar.desktop .account-trigger, .navigation .account-trigger')
    if (await sidebar.first().isVisible()) return sidebar.first().click()
    return page.getByRole('button', { name: /Demo ·/ }).first().click()
  }

  async function pickDemoArtist(page) {
    await openAccount(page)
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await dialog.locator('.account-option').filter({ hasText: 'Artist' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.locator('.page-workspace, .page-feed, main .content').first().waitFor({ timeout: 30000 })
  }

  async function readArtistLabel(page) {
    const headerPill = (await page.locator('.demo-pill.mobile').first().innerText().catch(() => '')).trim()
    const sidebar = page.locator('.sidebar.desktop .account-trigger')
    if (await sidebar.isVisible()) {
      const account = (
        (await sidebar.getAttribute('aria-label')) ||
        (await sidebar.innerText())
      ).replace(/\s+/g, ' ').trim()
      return { headerPill, account, surface: 'sidebar' }
    }
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    const menu = page.getByRole('dialog')
    await menu.waitFor()
    const trigger = menu.locator('.account-trigger')
    const account = (
      (await trigger.getAttribute('aria-label')) ||
      (await trigger.innerText())
    ).replace(/\s+/g, ' ').trim()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    return { headerPill, account, surface: 'menu' }
  }

  async function assertArtistVisible(page, step) {
    const { headerPill, account, surface } = await readArtistLabel(page)
    if (headerPill === 'Demo' && !/Artist/.test(headerPill)) {
      symptoms.push({
        device: label,
        step,
        symptom: 'mobile header demo pill omits role (shows "Demo" only)',
        headerPill,
        account,
        surface,
      })
    }
    if (!/Artist/.test(account)) {
      symptoms.push({ device: label, step, symptom: 'account label missing Artist role', account, headerPill, surface })
      await page.screenshot({ path: `${out}/${label}-${step}-role.png` })
    }
    assert.match(account, /Artist/i, `${label} ${step}: account should show Artist, saw "${account}" (${surface})`)
  }

  async function openFinance(page, step) {
    const sidebar = page.locator('.sidebar.desktop')
    if (await sidebar.isVisible()) {
      const fin = sidebar.getByRole('button', { name: 'Finance', exact: true })
      if (await fin.isVisible()) {
        await fin.click()
        await page.locator('.page-finance').waitFor({ timeout: 15000 })
        return
      }
    }
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    const menu = page.getByRole('dialog')
    await menu.waitFor()
    const finance = menu.getByRole('button', { name: 'Finance', exact: true })
    if (!(await finance.isVisible())) {
      symptoms.push({ device: label, step, symptom: 'Finance not in menu', menuText: await menu.innerText() })
      await page.screenshot({ path: `${out}/${label}-${step}-menu.png` })
    }
    await finance.click()
    try {
      await page.locator('.page-finance').waitFor({ timeout: 15000 })
    } catch {
      symptoms.push({
        device: label,
        step,
        symptom: 'Finance page did not mount',
        route: await page.evaluate(() => location.hash),
        body: await page.locator('main').innerText().catch(() => ''),
      })
      await page.screenshot({ path: `${out}/${label}-${step}-finance.png` })
      throw new Error(`${label} ${step}: .page-finance missing after Finance navigation`)
    }
  }

  const menuFinance = openFinance

  async function pollOpen(page) {
    const ok = await page.evaluate(async () => {
      const res = await fetch('/api', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Backpiece': '1' },
        body: JSON.stringify({ type: 'open' }),
      })
      return res.ok
    })
    assert.ok(ok, `${label}: open poll failed`)
    await page.waitForTimeout(400)
  }

  try {
    let page = await context.newPage()
    track(page)
    await waitShell(page)
    await pickDemoArtist(page)
    await assertArtistVisible(page, 'initial')
    await menuFinance(page, 'initial')
    await pollOpen(page)
    await menuFinance(page, 'after-poll')

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('main .content').waitFor({ timeout: 60000 })
    await assertArtistVisible(page, 'after-reload')
    await menuFinance(page, 'after-reload')

    const saved = await context.storageState()
    await context.close()
    const relaunch = await browser.newContext({
      ...profile,
      baseURL: base,
      timezoneId: 'America/Denver',
      storageState: saved,
      extraHTTPHeaders: { 'X-Backpiece': '1', 'X-Real-Ip': crypto.randomUUID() },
    })
    page = await relaunch.newPage()
    track(page)
    await waitShell(page)
    await pickDemoArtist(page)
    await assertArtistVisible(page, 'relaunch')
    await menuFinance(page, 'relaunch')
    await relaunch.close()
  } finally {
    await browser.close()
  }

  if (uiErrors.length) symptoms.push({ device: label, symptom: 'pageerror', uiErrors })
  if (badResponses.length) symptoms.push({ device: label, symptom: 'api-errors', badResponses })
  return symptoms
}

const all = []
for (const [device, label] of [['iPhone 14', 'phone'], ['iPad Pro 11', 'tablet']]) {
  console.log(`Running ${label} (${device})…`)
  all.push(...(await scenario(device, label)))
}

const failures = all.filter((s) => s.symptom && !s.symptom.includes('omits role'))
if (failures.length) {
  console.error('SYMPTOMS (Demo → Artist → Menu → Finance):')
  console.error(JSON.stringify(all, null, 2))
  process.exitCode = 1
} else {
  if (all.length) console.warn('Notes (non-blocking UI polish):', JSON.stringify(all, null, 2))
  console.log('PASS: Demo → Artist role visible and Menu → Finance on phone and tablet (refresh, poll, relaunch).')
}