// Run only against a local HTTPS server and a dedicated migrated bp_t_* database.
// BASE_URL=https://127.0.0.1:3590 BACKPIECE_ACCEPTANCE_DATABASE_URL=... node tests/cross-device.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { issueRegistrationInvite, registrationFields } from './acceptance-invite.mjs'
import { hash } from '../lib/privacy/tokens.mjs'

const origin = new URL(process.env.BASE_URL)
const db = new URL(process.env.BACKPIECE_ACCEPTANCE_DATABASE_URL)
assert.equal(origin.protocol, 'https:')
for (const url of [origin, db]) assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname))
assert.match(db.pathname, /^\/bp_t_[a-z0-9_]+$/)
for (const [key, value] of db.searchParams) {
  assert.equal(key, 'host')
  assert.match(value, /^\/tmp\//)
}
const browser = await chromium.launch()
const password = crypto.randomUUID()
const image = { name: 'test.webp', mimeType: 'image/webp', buffer: await readFile('public/art/relic.webp') }
const errors = []

async function device() {
  const context = await browser.newContext({ baseURL: origin.href, ignoreHTTPSErrors: true })
  const headers = { Origin: origin.origin, 'X-Backpiece': '1', 'Sec-Fetch-Site': 'same-origin' }
  async function act(type, fields = {}, expected = 200) {
    const response = await context.request.post('/api', { headers, data: { type, actor: client.id, ...fields } })
    const data = await response.json()
    assert.equal(response.status(), expected, `${type}: ${data.error || response.status()}`)
    if (data.state) client.id = data.state.me
    if (data.unchanged) {
      assert.equal(response.headers()['cache-control'], 'private, no-store')
      assert.deepEqual(Object.keys(data).sort(), ['revision', 'unchanged'])
      assert.ok((await response.body()).length < 200)
    }
    return data
  }
  async function register(role) {
    const handle = role + crypto.randomUUID().slice(0, 8)
    const email = `${handle}@example.invalid`
    const invite = issueRegistrationInvite(email)
    await act('register', registrationFields({ handle, name: handle, role, password, invite }))
    return { email, password }
  }
  async function upload(viewer) {
    return context.request.post('/api', {
      headers: { ...headers, 'X-Backpiece-Viewer': viewer },
      multipart: { actor: client.id, file: image },
    })
  }
  async function screen(route) {
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/#' + route)
    await page.locator('main').waitFor({ timeout: 60000 })
    await page.locator('main .content, .chat').first().waitFor({ timeout: 60000 })
    return page
  }
  const client = { context, act, register, upload, screen }
  return client
}

const composer = (page) => page.getByPlaceholder('Write a message…')
const bubble = (page, text) => page.locator('.bubble').getByText(text, { exact: true })
const wake = (page, event) => page.evaluate((name) => {
  const target = name === 'visibilitychange' ? document : window
  target.dispatchEvent(new Event(name))
}, event)

// Delay a real, already-decoded response past cancellation. A serial check
// must still prevent it replacing the result of a newer save or sign-out.
async function delayRead(page) {
  await page.evaluate(() => {
    const request = window.fetch
    window.fetch = async (...args) => {
      const response = await request(...args)
      if (args[0] === '/api' && JSON.parse(args[1].body).type === 'open') {
        window.fetch = request
        const body = await response.json()
        response.json = () => new Promise(resolve => {
          window.releaseRead = () => {
            delete window.releaseRead
            resolve(body)
          }
        })
      }
      return response
    }
  })
  await wake(page, 'focus')
  await page.waitForFunction(() => !!window.releaseRead)
}

try {
  const [phone, laptop, artist, outsider] = await Promise.all(Array.from({ length: 4 }, device))
  const demo = await phone.act('open')
  const second = await laptop.act('open')
  assert.notEqual(demo.viewer, second.viewer)
  await phone.act('board', { name: 'Phone demo only' })
  assert.equal((await laptop.act('open', { since: second.revision })).unchanged, true)
  assert.equal((await laptop.upload(demo.viewer)).status(), 409, 'stale form, same role but different demo')
  const owner = await phone.register('collector')
  await artist.register('artist')
  const stranger = await outsider.register('collector')
  const beforeLogin = await phone.act('open')
  const loggedIn = await laptop.act('login', owner)
  assert.equal(laptop.id, phone.id)
  assert.notEqual(beforeLogin.viewer, loggedIn.viewer)
  const cookie = (await laptop.context.cookies()).find(c => c.name === 'bp_user')
  assert.ok(cookie.secure && cookie.httpOnly)
  assert.ok(![cookie.value, hash(cookie.value), laptop.id].includes(loggedIn.viewer))
  const current = await phone.act('open', { since: beforeLogin.revision })
  assert.equal(current.state.account.devices, 2)
  assert.equal((await phone.act('open', { since: current.revision })).unchanged, true)
  assert.equal((await phone.act('open', { since: 'invalid' })).state.me, phone.id)
  const photo = await (await phone.upload(current.viewer)).json()
  assert.ok(photo.result.src)
  assert.equal((await laptop.context.request.get(photo.result.src)).status(), 200)
  assert.equal((await outsider.context.request.get(photo.result.src)).status(), 404)
  const outside = await outsider.act('open')
  await Promise.all([
    phone.act('board', { name: 'Phone private' }),
    laptop.act('board', { name: 'Laptop private' }),
  ])
  const boards = (await phone.act('open')).state.boards.map(b => b.name)
  assert.deepEqual(boards.sort(), ['Laptop private', 'Phone private'])
  assert.equal((await outsider.act('open', { since: outside.revision })).unchanged, true)
  console.log('PASS: private demos, two simultaneous sessions, concurrent saves, scoped markers and private media')

  const route = `messages/${artist.id}`
  const page = await laptop.screen(route)
  await composer(page).fill('Unsent reply')
  await phone.act('send', { user: artist.id, text: 'From my phone' })
  await bubble(page, 'From my phone').waitFor({ timeout: 12500 }) // automatic visible polling
  assert.equal(await composer(page).inputValue(), 'Unsent reply')
  for (const event of ['visibilitychange', 'pageshow', 'online', 'focus']) {
    await phone.act('send', { user: artist.id, text: event })
    await wake(page, event)
    await bubble(page, event).waitFor({ timeout: 3500 })
    assert.equal(await composer(page).inputValue(), 'Unsent reply')
  }
  await phone.act('send', { user: artist.id, text: 'Before local save' })
  await delayRead(page)
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await bubble(page, 'Unsent reply').waitFor()
  await page.evaluate(() => window.releaseRead())
  assert.equal(await bubble(page, 'Unsent reply').count(), 1)
  assert.equal((await outsider.act('open')).state.messages.length, 0)
  console.log('PASS: automatic and foreground refresh, draft preservation, late read after a save')

  const sibling = await laptop.screen('settings')
  await composer(page).fill('Must not cross accounts')
  await phone.act('send', { user: artist.id, text: 'Old account only' })
  await delayRead(page)
  await sibling.getByRole('button', { name: 'Account & sign out' }).click()
  await sibling.getByRole('button', { name: 'Sign out to demo' }).click()
  await page.getByRole('button', { name: /Demo · Collector/ }).waitFor({ timeout: 3500 })
  await page.evaluate(() => window.releaseRead())
  assert.equal(await composer(page).count(), 0)
  assert.equal((await laptop.context.request.get(photo.result.src)).status(), 404)
  assert.equal((await phone.act('open')).state.account.devices, 1)
  await laptop.act('login', stranger)
  assert.equal((await laptop.upload(loggedIn.viewer)).status(), 409)
  await page.evaluate(() => new BroadcastChannel('backpiece-session').postMessage('session'))
  await page
    .getByRole('button', { name: new RegExp(stranger.email.split('@')[0]) })
    .waitFor({ timeout: 15000 })
  await page.goto('/#' + route)
  assert.equal(await composer(page).inputValue(), '')
  assert.equal(await page.locator('.bubble').count(), 0)
  await laptop.act('login', owner)
  await page.reload()
  await bubble(page, 'Unsent reply').waitFor()
  await composer(page).fill('Revoked draft')
  await phone.act('account.devices', { current: password })
  await wake(page, 'visibilitychange')
  await page.getByRole('button', { name: /Demo · Collector/ }).waitFor({ timeout: 3500 })
  assert.equal(await composer(page).count(), 0)
  const restored = await phone.act('demo', { role: 'collector' })
  assert.ok(restored.state.boards.some(b => b.name === 'Phone demo only'))
  assert.ok(!(await laptop.act('open')).state.boards.some(b => b.name === 'Phone demo only'))
  assert.deepEqual(errors, [])
  console.log('PASS: sign-out across tabs, stale upload rejection, re-login persistence, remote revocation and demo return')
} finally {
  await browser.close()
}
