/**
 * Finish-session checkout must show priorDueCents as a positive Previous balance due row.
 */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { request } from 'playwright'
import { issueRegistrationInvite, registrationFields } from './acceptance-invite.mjs'

const base = process.env.BASE_URL || 'http://localhost:3300'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname))
const password = crypto.randomUUID()
const suffix = crypto.randomUUID().slice(0, 8)

const headers = { 'X-Backpiece': '1', Origin: base, 'Sec-Fetch-Site': 'same-origin' }
const collectorHttp = await request.newContext({ baseURL: base, extraHTTPHeaders: headers })
const artistHttp = await request.newContext({ baseURL: base, extraHTTPHeaders: headers })
let projectId
const collectorHandle = `collector_${suffix}`
const artistHandle = `artist_${suffix}`
try {
  async function register(http, role, handle) {
    const fields = registrationFields({
      handle,
      name: role,
      role,
      password,
      invite: issueRegistrationInvite(`${handle}@example.invalid`),
    })
    const r = await http.post('/api', { data: { type: 'register', ...fields } })
    assert.ok(r.ok(), await r.text())
    return (await r.json()).state.me
  }
  const collectorId = await register(collectorHttp, 'collector', collectorHandle)
  const artistId = await register(artistHttp, 'artist', artistHandle)
  const ref = await readFile('public/art/relic.webp')
  const up = await collectorHttp.post('/api', {
    multipart: {
      actor: collectorId,
      file: { name: 'ref.webp', mimeType: 'image/webp', buffer: ref },
    },
  })
  assert.ok(up.ok(), await up.text())
  const consult = await collectorHttp.post('/api', {
    data: {
      actor: collectorId,
      type: 'project.consult',
      artist: artistId,
      image: (await up.json()).result.src,
      title: 'Prior due UI',
      placement: 'Arm',
      description: 'Checkout prior balance row',
    },
  })
  assert.ok(consult.ok(), await consult.text())
  projectId = (await consult.json()).result.id
  const accept = await artistHttp.post('/api', {
    data: {
      actor: artistId,
      type: 'project.accept',
      id: projectId,
      estimated: 10,
      price: 1000,
      deposit: 0,
    },
  })
  assert.ok(accept.ok(), await accept.text())
  const firstSession = await artistHttp.post('/api', {
    data: {
      actor: artistId,
      type: 'project.session',
      id: projectId,
      minutes: 60,
      used: 0,
      paymentCents: 0,
      method: 'cash',
      note: 'First sitting unpaid',
    },
  })
  assert.ok(firstSession.ok(), await firstSession.text())
  const purchase = await collectorHttp.post('/api', {
    data: {
      actor: collectorId,
      type: 'project.purchase',
      id: projectId,
      minutes: 120,
      amount: 360,
      checkout: 'test',
    },
  })
  assert.ok(purchase.ok(), await purchase.text())

  const login = await artistHttp.post('/api', {
    data: {
      type: 'login',
      email: `${artistHandle}@example.invalid`,
      password,
    },
  })
  assert.ok(login.ok(), await login.text())
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    storageState: await artistHttp.storageState(),
  })
  const page = await context.newPage()
  await page.goto(`${base}/#projects`)
  await page.goto(`${base}/#projects`)
  await page.getByText('Prior due UI').click()
  await page.getByRole('button', { name: /Record session/i }).click()
  const dialog = page.locator('dialog[aria-label="Record session"]')
  await dialog.locator('select').first().selectOption('finish')
  await dialog.locator('input[name=used]').fill('120')
  await page.waitForTimeout(400)
  const breakdown = await dialog.locator('.pj-checkout').innerText()
  assert.match(breakdown, /Previous balance due\n\$180\.00/, breakdown)
  await browser.close()
  console.log('PASS: finish checkout shows positive Previous balance due for priorDueCents')
} finally {
  await collectorHttp.dispose()
  await artistHttp.dispose()
}