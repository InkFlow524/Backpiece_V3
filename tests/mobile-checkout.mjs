// Run with Playwright WebKit against a local production build and its disposable
// PostgreSQL database: BASE_URL=... BACKPIECE_ACCEPTANCE_DATABASE_URL=... node tests/mobile-checkout.mjs
import assert from 'node:assert/strict'
import { devices, webkit } from 'playwright'
import { today } from '../lib/finance/expenses.mjs'
import { acceptanceDatabaseUrl, issueRegistrationInvite, registrationFields } from './acceptance-invite.mjs'

const base = process.env.BASE_URL || 'http://127.0.0.1:3300'
const local = ['localhost', '127.0.0.1', '[::1]']
assert.ok(local.includes(new URL(base).hostname))
const db = new URL(acceptanceDatabaseUrl())
assert.ok(['postgres:', 'postgresql:'].includes(db.protocol) && local.includes(db.hostname))
for (const host of db.searchParams.getAll('host')) assert.ok(local.includes(host) || host.startsWith('/'))

const run = crypto.randomUUID().slice(0, 8)
const title = `Botanical ${run}`
const browser = await webkit.launch()
const errors = []
const tap = (root, name) => root.getByRole('button', { name, exact: true }).tap()

async function member(role, device) {
  const context = await browser.newContext({
    ...devices[device],
    baseURL: base,
    timezoneId: 'America/Denver',
    extraHTTPHeaders: { 'X-Real-Ip': crypto.randomUUID() },
  })
  context.setDefaultTimeout(12000)
  const handle = `${role}_${run}`
  const email = `${handle}@example.invalid`
  const password = crypto.randomUUID()
  let actor
  async function act(type, fields = {}) {
    const response = await context.request.post('/api', {
      headers: { 'X-Backpiece': '1', Origin: base },
      data: { type, actor, ...fields },
    })
    const json = await response.json()
    assert.ok(response.ok(), `${role} ${type}: ${json.error}`)
    return json
  }
  const fields = registrationFields({ handle, role, name: handle, password, invite: issueRegistrationInvite(email) })
  actor = (await act('register', fields)).state.me
  async function openProject() {
    // Existing invite-only members must be able to sign in without reusing an invite.
    await context.clearCookies()
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`)
    })
    await page.goto('/')
    await page.locator('main').waitFor({ timeout: 30000 })
    const mobileDemo = page.getByRole('button', { name: 'Demo', exact: true })
    if (await mobileDemo.waitFor({ timeout: 4000 }).then(() => true).catch(() => false)) {
      await mobileDemo.tap()
    } else {
      const account = page.getByRole('button', { name: /Demo ·/ }).first()
      await account.waitFor({ timeout: 15000 })
      await account.tap()
    }
    const dialog = page.getByRole('dialog')
    await tap(dialog, 'Sign in')
    await dialog.locator('input[name=email]').fill(email)
    await dialog.locator('input[name=password]').fill(password)
    await tap(dialog.locator('form'), 'Sign in')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await act('open')).state.me, actor)
    await page.goto('/#projects')
    await page.getByRole('heading', { name: title }).waitFor({ timeout: 20000 })
    await page.getByRole('heading', { name: title }).tap()
    await page.locator('.pj-status', { hasText: 'Active' }).waitFor()
    return page
  }
  return { actor, act, openProject }
}

async function rotate(page, device) {
  await page.setViewportSize(devices[device].viewport)
  await page.evaluate(() => document.fonts.ready)
  const overflow = await page.evaluate(() => {
    const modal = document.querySelector('dialog[open]')
    return Math.max(document.documentElement.scrollWidth - innerWidth, modal ? modal.scrollWidth - modal.clientWidth : 0)
  })
  assert.ok(overflow <= 1, `${device} has ${overflow}px horizontal overflow`)
}

try {
  const artist = await member('artist', 'iPad Pro 11')
  const client = await member('collector', 'iPhone 14')
  const studio = await member('studio', 'iPad Pro 11')
  const roster = { artist: artist.actor, studio: studio.actor }
  await studio.act('business.studio.invite', { ...roster, kind: 'resident' })
  await artist.act('business.studio.accept', { ...roster, scheduling: true })
  await artist.act('commercial.agreement', { studio: studio.actor, model: 'percentage', basisPoints: 3000, tips: false })
  const { id } = (await client.act('project.consult', {
    artist: artist.actor, title, placement: 'Arm', description: 'Botanical sleeve',
  })).result
  await artist.act('project.accept', { id, estimated: 3, price: 1000, deposit: 200 })
  await client.act('project.pay', { id, purpose: 'deposit', amount: 200, checkout: 'test' })
  const offered = await artist.act('project.offer', { id, minutes: 180, amount: 450 })
  const offer = offered.state.projects.find((p) => p.id === id).offers[0].id
  await client.act('project.purchase', { id, offer, amount: 450, checkout: 'test' })
  await artist.act('commercial.expense', {
    project: id, date: today(), vendor: 'Test supplier', category: 'Ink', amountCents: 7500,
  })

  const phone = await client.openProject()
  await tap(phone, 'Book appointment')
  const booking = phone.getByRole('dialog')
  await booking.locator('input[name=minutes]').fill('180')
  await rotate(phone, 'iPhone 14 landscape')
  assert.equal(await booking.locator('input[name=minutes]').inputValue(), '180')
  await tap(booking, 'Book appointment')
  await phone.locator('.pj-appointment').first().waitFor()
  await rotate(phone, 'iPhone 14')
  const calendar = (await studio.act('open')).state.scheduling.projects.find((p) => p.id === id)
  assert.equal(calendar.appointments[0].minutes, 180)
  assert.ok(!('ledger' in calendar))

  const tablet = await artist.openProject()
  await tap(tablet, 'Record session')
  const checkout = tablet.getByRole('dialog')
  await checkout.getByLabel('After this sitting').selectOption('finish')
  assert.equal(await checkout.locator('input[name=used]').inputValue(), '180')
  await tap(checkout, /Apply full payment.*\$350/)
  await checkout.getByLabel('Tip received').fill('100')
  await checkout.getByLabel('Payment method').selectOption('cash')
  await checkout.locator('input[name=receipt]').tap()
  await rotate(tablet, 'iPad Pro 11 landscape')
  assert.equal(await checkout.getByLabel('Tip received').inputValue(), '100')
  assert.match(await checkout.locator('.pj-checkout').innerText(), /Studio.*30%.*\s+\$300\.00/)
  await tap(checkout, 'Save session & update bank')
  await tablet.locator('.pj-status', { hasText: 'Completed' }).waitFor()
  await tap(tablet.locator('.sidebar'), 'Finance')
  await tablet.locator('.fin-amount', { hasText: '$725.00' }).waitFor()
  await rotate(tablet, 'iPad Pro 11')
  await tablet.reload()
  await tablet.locator('.fin-amount', { hasText: '$725.00' }).waitFor()

  await phone.reload()
  await phone.locator('.pj-status', { hasText: 'Completed' }).waitFor()
  const { state } = await client.act('open')
  const project = state.projects.find((p) => p.id === id)
  assert.equal(project.sessions.length, 1)
  assert.equal(project.balance, 0)
  const [receipt] = state.commercial.documents
  assert.equal(receipt.paidCents, 110000)
  assert.equal(receipt.dueCents, 0)
  assert.equal(receipt.tipCents, 10000)
  const owner = (await studio.act('open')).state.commercial
  assert.deepEqual(owner.shares, [])
  assert.deepEqual(owner.documents, [])
  assert.deepEqual(errors, [])
  console.log('PASS: WebKit touch booking, rotation, checkout, $725 take-home, client receipt and studio isolation')
} finally {
  await browser.close()
}
