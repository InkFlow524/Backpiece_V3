import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { migrate } from '../scripts/migrate.mjs'
import { createNetworkState, loadNetwork, saveNetwork } from '../lib/storage/network.mjs'
import {
  actNotifications, notificationSnapshot, purgeNotifications, sendAccountEmail, syncNotifications, viewNotifications,
} from '../lib/notifications.mjs'
import { authorized, dispatch, unsubscribe } from '../lib/notifications/dispatch.mjs'
import { collectEvents, timing, visible } from '../lib/notifications/events.mjs'
import { defaults, afterQuiet, readSettings } from '../lib/notifications/preferences.mjs'
import { deliver, enabled, validateSubscription } from '../lib/notifications/providers.mjs'

const t0 = Date.now()
const when = hours => new Date(t0 + hours * 3600000).toISOString()
const collector = { id: crypto.randomUUID(), role: 'collector', handle: 'fixture-c', followers: [] }
const artist = { id: crypto.randomUUID(), role: 'artist', handle: 'fixture-a', followers: [collector.id] }
const fixture = () => ({
  users: [artist, collector], posts: [], messages: [], notifications: [], waitlist: [],
  projects: [{
    id: 'p', artist: artist.id, collector: collector.id, title: 'Fixture', price: 900, paid: 0, deposit: 100,
    appointments: [], timeline: [], sessions: [], materials: [], ledger: [], aftercare: [], status: 'active',
  }],
})
const mockEnv = {
  NOTIFICATIONS_MODE: 'live', NOTIFICATIONS_CHANNELS: 'email,account,push,sms',
  NOTIFICATIONS_ORIGIN: 'https://fixture.invalid', NOTIFICATIONS_FROM: 'test@fixture.invalid',
  RESEND_API_KEY: crypto.randomUUID(), TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: crypto.randomUUID(), TWILIO_FROM: '+12025550101',
  NOTIFICATIONS_SMS_ALLOWLIST: `${collector.id}:+12025550100`,
  VAPID_SUBJECT: 'mailto:test@fixture.invalid', VAPID_PRIVATE_KEY: 'fixture', VAPID_PUBLIC_KEY: 'fixture',
}
const mockSubscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/test',
  keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16).toString('base64url') },
}

test('quiet hours cross midnight and local clock changes; expired visits are not reminded', () => {
  const settings = { ...defaults, quiet: true, until: '02:30' }
  const spring = Date.parse('2026-03-08T06:00Z')
  assert.equal(afterQuiet(spring, settings), Date.parse('2026-03-08T09:00Z'))
  assert.equal(afterQuiet(Date.parse('2026-11-01T07:30Z'), settings), Date.parse('2026-11-01T09:30Z'))
  assert.equal(timing({ kind: 'appointment', starts: when(1) }, defaults, t0), undefined)
  const visit = { kind: 'consult', starts: '2026-03-08T08:15Z', expires: Date.parse('2026-03-08T08:15Z') }
  assert.equal(timing(visit, { ...settings, leadHours: 1 }, spring), undefined)
  assert.throws(() => readSettings({ ...settings, from: '25:00' }, false))
  assert.throws(() => readSettings({ ...settings, zone: 'Moon' }, false))
  assert.throws(() => readSettings({ ...settings, healDays: -1 }, false))
})

test('trusted domain changes select recipients without using private drafts or message contents', () => {
  const s = fixture()
  const p = s.projects[0]
  function changed(mutate, actor = artist) {
    const before = notificationSnapshot(s)
    mutate()
    return collectEvents(s, actor, before).events.map(e => e.kind)
  }
  assert.deepEqual(changed(() => p.materials.push({ private: true })), [])
  assert.deepEqual(changed(() => { p.status = 'requested' }, collector), ['request'])
  assert.deepEqual(changed(() => { p.status = 'accepted' }), ['deposit'])
  assert.deepEqual(changed(() => { p.aftercare.push({ id: 'c' }) }), ['aftercare'])
  assert.deepEqual(changed(() => { p.timeline.push({ id: 't' }) }), ['project'])
  assert.deepEqual(changed(() => {
    p.ledger.push({
      id: 'l', kind: 'deposit', version: 3, cashCents: 10000, depositCents: 10000,
      amountCents: 10000, author: collector.id, created: when(0), method: 'test',
    })
  }), ['payment', 'payment'])
  assert.deepEqual(changed(() => {
    p.ledger.push({
      id: 'v3', kind: 'payment', version: 3, cashCents: 5000, paymentCents: 5000, amountCents: 5000,
      author: artist.id, created: when(0), method: 'stripe',
    })
  }), ['payment', 'payment'])
  assert.deepEqual(changed(() => { p.sessions.push({ id: 's', created: when(0) }) }), ['balance', 'checkin', 'healed'])
  assert.deepEqual(changed(() => {
    s.posts.push({
      id: 'f', kind: 'flash', privacy: 'followers', author: artist.id, image: '/flash/fixture.webp',
    })
  }), ['flash'])
  assert.ok(visible(s, collector.id, 'flash', 'post/f', 'f'))
  assert.deepEqual(changed(() => {}), [])
  const pendingSrc = '/api/media/pending-flash'
  s.uploads = [{ id: 'up-f', owner: artist.id, src: pendingSrc, purpose: 'post', publicApproved: false }]
  assert.deepEqual(changed(() => {
    s.posts.push({ id: 'fp', kind: 'flash', privacy: 'followers', author: artist.id, image: pendingSrc })
  }), [])
  assert.ok(!visible(s, collector.id, 'flash', 'post/fp', 'fp'))
  const late = { id: crypto.randomUUID(), role: 'collector', handle: 'late', followers: [] }
  s.users.push(late)
  artist.followers.push(late.id)
  s.blocks = [{ owner: late.id, user: artist.id }]
  assert.deepEqual(changed(() => { s.uploads[0].publicApproved = true }), ['flash'])
  s.blocks = []
  assert.ok(visible(s, collector.id, 'flash', 'post/fp', 'fp'))
  assert.deepEqual(changed(() => { s.uploads[0].withdrawn = when(0) }), [])
  assert.ok(!visible(s, collector.id, 'flash', 'post/fp', 'fp'))
  assert.ok(!changed(() => { p.timeline.push({ id: 'noop-flash-guard' }) }).includes('flash'))
  artist.followers = []
  assert.deepEqual(changed(() => {
    s.posts.push({
      id: 'hist', kind: 'flash', privacy: 'followers', author: artist.id, image: '/flash/hist.webp',
    })
  }), [])
  assert.deepEqual(changed(() => { artist.followers.push(collector.id) }), [])
  assert.deepEqual(changed(() => { artist.followers.push(late.id) }), [])
  s.blocks = [{ owner: collector.id, user: artist.id }]
  assert.ok(!visible(s, collector.id, 'flash', 'post/f', 'f'))
  assert.ok(!visible(s, collector.id, 'project', 'project/p'))
  assert.deepEqual(changed(() => { s.blocks = [] }), [])
  assert.ok(!changed(() => {}).includes('flash'))
  assert.ok(visible(s, collector.id, 'flash', 'post/f', 'f'))
  s.waitlist.push({ id: 'w', owner: artist.id, client: 'other', joinedBy: 'other' })
  const item = { id: 'a', status: 'pending', start: when(48) }
  assert.deepEqual(changed(() => p.appointments.push(item), collector), ['request'])
  assert.deepEqual(changed(() => { item.status = 'scheduled' }), ['confirmed', 'appointment', 'confirmed', 'appointment'])
  assert.deepEqual(changed(() => { item.status = 'cancelled' }), ['cancelled', 'waitlist'])
  assert.deepEqual(changed(() => p.appointments.push({ ...item, id: 'b', status: 'scheduled', replaces: 'a' })),
    ['changed', 'appointment', 'changed', 'appointment'])
})

test('only explicit operator configuration enables adapters; fixture-only email, SMS, web push and security', async () => {
  const calls = []
  const request = async (...args) => { calls.push(args); return { ok: true } }
  const job = { id: crypto.randomUUID(), actor: collector.id, network: 'public', email: 'recipient@fixture.invalid',
    kind: 'message', channel: 'sms', phone: '+12025550100', subscription: mockSubscription }
  assert.ok(!enabled('email', {}))
  assert.ok(!enabled('email', { ...mockEnv, NOTIFICATIONS_MODE: 'preview' }))
  assert.ok(!authorized('Bearer x', { NOTIFICATIONS_CRON_SECRET: 'x' }))
  const secret = crypto.randomUUID()
  assert.ok(authorized(`Bearer ${secret}`, { NOTIFICATIONS_CRON_SECRET: secret }))
  assert.ok(!authorized('invalid', { NOTIFICATIONS_CRON_SECRET: secret }))
  assert.equal(await deliver({ ...job, network: 'demo' }, { env: mockEnv, request }), 'cancelled')
  assert.equal(await deliver({ ...job, actor: 'other' }, { env: mockEnv, request }), 'cancelled')
  const account = { ...job, kind: 'recovery', code: crypto.randomUUID() }
  assert.deepEqual(await sendAccountEmail(account, {}, request), { status: 'preview' })
  assert.deepEqual(await sendAccountEmail({ ...account, network: 'demo' }, mockEnv, request), { status: 'preview' })
  assert.equal(calls.length, 0)
  assert.equal(await deliver(job, { env: mockEnv, request }), 'accepted')
  assert.match(calls[0][1].body.get('Body'), /STOP/)
  for (const kind of ['verification', 'recovery']) {
    const response = await sendAccountEmail({ ...account, kind }, mockEnv, request)
    assert.deepEqual(response, { status: 'accepted' })
    assert.ok(JSON.parse(calls.at(-1)[1].body).text.includes(account.code))
  }
  const push = { sendNotification: async (...args) => calls.push(args) }
  assert.equal(await deliver({ ...job, channel: 'push' }, { env: mockEnv, push }), 'accepted')
  assert.deepEqual(calls.at(-1)[0], mockSubscription)
  assert.ok(!calls.at(-1)[1].includes(job.phone))
  assert.throws(() => validateSubscription({ ...mockSubscription, endpoint: 'https://fixture.invalid/' }))
  assert.throws(() => validateSubscription({ ...mockSubscription, endpoint: 'https://fcm.googleapis.com:8000/x' }))
})

test('durable in-app reminders, demo isolation, dispatch commit boundaries, deduplication and opt-out', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.transaction(tx => migrate(tx))
  const run = work => db.transaction(tx => work((q, p) => tx.query(q, p).then(r => r.rows)))
  const s = fixture()
  const ctx = (sql, network = 'demo') => ({ sql, network, demo: network !== 'public' })
  const view = (sql, actor, network) => viewNotifications(s, actor, ctx(sql, network), {
    users: s.users, projects: s.projects, notifications: [],
  })
  await run(async sql => {
    for (const name of ['public', 'demo', 'other-demo']) await createNetworkState(sql, name, s)
    await sql(`insert into accounts(id,email,password_hash,email_verified_at) values($1,$2,'fixture',now())`,
      [collector.id, 'recipient@fixture.invalid'])
  })
  const settings = structuredClone(defaults)
  settings.channels.email = true
  const save = { type: 'notifications.save', settings, version: 0 }
  await assert.rejects(run(sql => actNotifications(s, collector, save, ctx(sql))), /permission/)
  await run(sql => actNotifications(s, collector, { ...save, consent: { email: true } }, ctx(sql)))
  await assert.rejects(run(sql => actNotifications(s, collector, save, ctx(sql))), /changed/)
  const before = notificationSnapshot(s)
  const visit = { id: 'a', start: when(80), kind: 'consult', status: 'scheduled' }
  s.projects[0].appointments.push(visit)
  const schedule = sql => syncNotifications(s, artist, { type: 'schedule.book' }, before, ctx(sql))
  await run(schedule)
  await run(schedule)
  const first = await run(sql => view(sql, collector))
  assert.equal(first.notifications.length, 1)
  assert.equal(first.notificationCenter.planned.length, 1)
  assert.equal(first.notificationCenter.planned[0].due, when(56))
  assert.ok(first.notificationCenter.history.some(row => row.status === 'preview'))
  assert.ok(!first.notificationCenter.history.some(row => row.status === 'queued'))
  assert.equal((await run(sql => view(sql, collector, 'other-demo'))).notifications.length, 0)
  const preview = await run(sql => actNotifications(s, collector, {
    type: 'notifications.preview', kind: 'verification', channel: 'email', code: 'DO-NOT-LOG',
  }, ctx(sql)))
  assert.ok(!JSON.stringify(preview).includes('DO-NOT-LOG'))
  assert.ok(!(await run(sql => sql(`select 1 from notification_events where actor=$1 and kind='verification'`, [collector.id]))).length)
  await run(sql => syncNotifications(s, collector, { type: 'notifyRead', route: 'project/p' }, before, ctx(sql)))
  assert.equal((await run(sql => view(sql, collector))).notifications[0].read, true)
  assert.equal((await run(sql => view(sql, artist))).notifications[0].read, false)
  await run(sql => actNotifications(s, collector, { ...save, settings: { ...settings, leadHours: 2 }, version: 1 }, ctx(sql)))
  assert.equal((await run(sql => view(sql, collector))).notificationCenter.planned[0].due, when(78))
  const previous = notificationSnapshot(s)
  visit.status = 'cancelled'
  await run(sql => syncNotifications(s, artist, { type: 'schedule.cancel' }, previous, ctx(sql)))
  assert.deepEqual((await run(sql => view(sql, collector))).notificationCenter.planned, [])
  await run(sql => purgeNotifications(sql, 'demo', collector.id))
  assert.equal((await run(sql => view(sql, collector))).notificationCenter.history.length, 0)

  // Enable a fixture channel in this test process only. All provider calls
  // go through the injected stub. No live DB, contact details or keys.
  const old = Object.fromEntries(Object.keys(mockEnv).map(key => [key, process.env[key]]))
  Object.assign(process.env, mockEnv)
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  await run(sql => actNotifications(s, collector, { ...save, consent: { email: true } }, ctx(sql, 'public')))
  async function send(sql, id) {
    const action = { type: 'send', user: collector.id }
    const network = await loadNetwork(sql, 'public', { actor: artist.id, action })
    const snapshot = notificationSnapshot(network)
    network.messages.push({ id, from: artist.id, to: collector.id, text: 'PRIVATE' })
    await syncNotifications(network, artist, action, snapshot, ctx(sql, 'public'))
    await saveNetwork(sql, 'public', network)
  }
  await assert.rejects(run(async sql => { await send(sql, 'rolled-back'); throw Error('rollback') }), /rollback/)
  const requests = []
  const options = { env: mockEnv, request: async (_url, { body }) => {
    requests.push(JSON.parse(body))
    return { ok: true }
  } }
  assert.equal((await dispatch(run, options)).accepted, 0)
  await run(sql => send(sql, 'one'))
  const abortClaim = work => run(async sql => { await work(sql); throw Error('commit conflict') })
  await assert.rejects(dispatch(abortClaim, options), /commit conflict/)
  assert.equal(requests.length, 0)
  await Promise.all([dispatch(run, options), dispatch(run, options)])
  assert.equal(requests.length, 1)
  assert.ok(!requests[0].text.includes('PRIVATE'))
  const token = new URL(requests[0].headers['List-Unsubscribe'].slice(1, -1)).searchParams.get('token')
  await run(sql => send(sql, 'two'))
  await run(sql => unsubscribe(sql, token))
  await run(sql => unsubscribe(sql, token))
  await dispatch(run, options)
  assert.equal(requests.length, 1)
  const center = (await run(sql => view(sql, collector, 'public'))).notificationCenter
  assert.equal(center.settings.channels.email, false)
  assert.ok(center.history.some(row => row.status === 'accepted'))
  assert.ok(center.history.some(row => row.status === 'cancelled'))
  assert.ok(!JSON.stringify(center).includes(token))
  assert.ok(!JSON.stringify(center).includes('fixture.invalid'))
  assert.ok(!(await run(sql => sql('select * from notification_events'))).some(row =>
    JSON.stringify(row).includes('PRIVATE') || JSON.stringify(row).includes(token)))
})

// Disposable local signing fixture, never an Apple key. Every simulated
// provider exchange goes through an injected transport, not a network client.
function appleFixture() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const device = { token: 'ab'.repeat(32), environment: 'sandbox', topic: 'invalid.fixture.app' }
  const env = {
    NOTIFICATIONS_MODE: 'live', NOTIFICATIONS_CHANNELS: 'apns', NOTIFICATIONS_ORIGIN: 'https://fixture.invalid',
    APNS_ENVIRONMENT: device.environment, APNS_TOPIC: device.topic, APNS_TEAM_ID: 'FIXTURE123', APNS_KEY_ID: 'FIXTURE456',
    APNS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }
  return { device, env, publicKey }
}

test('Apple is independently gated; only signed fixed-content alerts reach the mock transport', async () => {
  const { device, env, publicKey } = appleFixture()
  const job = { channel: 'apns', id: crypto.randomUUID(), network: 'public', apns_device: crypto.randomUUID(),
    actor: collector.id, kind: 'appointment', starts_at: when(24), device, text: 'PRIVATE' }
  const calls = []
  const apns = async (...args) => { calls.push(args); return { status: 200 } }
  for (const key of Object.keys(env)) {
    assert.equal(await deliver(job, { env: { ...env, [key]: '' }, apns }), 'cancelled')
  }
  for (const extra of [{ NOTIFICATIONS_MODE: 'preview' }, { NOTIFICATIONS_CHANNELS: 'push' },
    { APNS_PRIVATE_KEY: 'invalid' }, { APNS_ENVIRONMENT: 'test' }, { NOTIFICATIONS_ORIGIN: 'http://fixture.invalid' }])
    assert.equal(await deliver(job, { env: { ...env, ...extra }, apns }), 'cancelled')
  assert.equal(await deliver({ ...job, network: 'demo' }, { env, apns }), 'cancelled')
  assert.equal(await deliver({ ...job, device: { ...device, topic: 'invalid.other' } }, { env, apns }), 'cancelled')
  assert.equal(calls.length, 0)
  assert.equal(await deliver(job, { env, apns }), 'accepted')
  const [[host, headers, body]] = calls
  assert.equal(host, 'https://api.sandbox.push.apple.com')
  assert.equal(headers[':path'], `/3/device/${device.token}`)
  assert.equal(headers['apns-topic'], device.topic)
  assert.equal(headers['apns-expiration'], '0')
  const [header, payload, signature] = headers.authorization.slice(7).split('.')
  assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url')))
  assert.deepEqual(JSON.parse(body), {
    aps: { alert: { title: 'Backpiece', body: 'Open Backpiece to check your notifications.' } },
    url: 'https://fixture.invalid/#notifications',
  })
  assert.equal(await deliver(job, { env, apns: async () => ({ status: 400, reason: 'BadDeviceToken' }) }), 'expired')
  assert.equal(await deliver(job, { env, apns: async () => { throw Error('PRIVATE') } }), 'failed')
})

test('Apple device consent is session-bound, multi-device, private and uses the shared outbox', async t => {
  const { device, env } = appleFixture()
  const db = new PGlite()
  t.after(() => db.close())
  await db.transaction(tx => migrate(tx))
  const run = work => db.transaction(tx => work((q, p) => tx.query(q, p).then(r => r.rows)))
  const ctx = sql => ({ sql, demo: false, network: 'public' })
  const s = fixture()
  const one = crypto.randomUUID(), two = crypto.randomUUID(), other = crypto.randomUUID()
  const act = (action, session = one, actor = collector) =>
    run(sql => actNotifications(s, actor, action, ctx(sql), session))
  const center = async () => (await run(sql => viewNotifications(s, collector, ctx(sql), {
    users: s.users, projects: s.projects, notifications: [],
  }, one))).notificationCenter
  await run(async sql => {
    await createNetworkState(sql, 'public', s)
    for (const { id } of s.users) await sql("insert into accounts(id,email,password_hash) values($1,$2,'test')",
      [id, `${id}@fixture.invalid`])
    for (const [session, user] of [[one, collector], [two, collector], [other, artist]])
      await sql("insert into sessions(token_hash,network,actor) values($1,'public',$2)", [session, user.id])
  })
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const enable = { type: 'notifications.apnsEnable', device, consent: true }
  Object.assign(process.env, env, { NOTIFICATIONS_MODE: 'preview' })
  await assert.rejects(act(enable), /unavailable/)
  Object.assign(process.env, env)
  await assert.rejects(run(sql => actNotifications(s, collector, enable, { ...ctx(sql), demo: true }, one)), /unavailable/)
  await assert.rejects(act(enable, other), /Sign in/)
  await assert.rejects(act({ ...enable, consent: false }), /permission/)
  for (const extra of [{ environment: 'production' }, { topic: 'invalid.other' }, { token: '../bad' }])
    await assert.rejects(act({ ...enable, device: { ...device, ...extra } }), /environment/)
  await act(enable)
  await assert.rejects(act(enable, other, artist), /already connected/)
  const second = { ...device, token: 'cd'.repeat(40) }
  await act({ ...enable, device: second }, two)
  const first = await center()
  assert.equal(first.apple.devices.length, 2)
  assert.equal(first.apple.devices.filter(d => d.current).length, 1)
  const deviceId = first.apple.devices.find(d => d.current).id
  const remove = { type: 'notifications.unsubscribe', channel: 'apns', deviceId }
  await act(remove, other, artist)
  const rotated = { ...device, token: 'ef'.repeat(32) }
  const refresh = { type: 'notifications.apnsRefresh', deviceId, device: rotated }
  assert.equal((await act(refresh, two)).refreshed, false)
  assert.equal((await act(refresh)).refreshed, true)
  async function enqueueMessage() {
    await run(async sql => {
      const state = await loadNetwork(sql, 'public')
      const snapshot = notificationSnapshot(state)
      state.messages.push({ id: crypto.randomUUID(), from: artist.id, to: collector.id, text: 'PRIVATE' })
      await syncNotifications(state, artist, { type: 'send' }, snapshot, ctx(sql))
      await syncNotifications(state, artist, { type: 'send' }, snapshot, ctx(sql))
      await saveNetwork(sql, 'public', state)
    })
  }
  const calls = []
  const options = { env, apns: async (_, headers) => {
    calls.push(headers[':path'])
    return { status: 200 }
  } }
  await enqueueMessage()
  await Promise.all([dispatch(run, options), dispatch(run, options)])
  assert.deepEqual(calls.sort(), [second, rotated].map(d => `/3/device/${d.token}`).sort())
  await enqueueMessage()
  const clock = offset => when(offset).slice(11, 16)
  const quiet = { ...defaults, zone: 'UTC', quiet: true, from: clock(-1), until: clock(1) }
  await act({ type: 'notifications.save', settings: quiet, version: 0 })
  assert.equal((await dispatch(run, options)).skipped, 2)
  assert.equal(calls.length, 2)
  await act({ type: 'notifications.save', version: 1,
    settings: { ...defaults, topics: { ...defaults.topics, messages: false } } })
  assert.equal((await run(sql => sql("select 1 from notification_events where status='queued'"))).length, 0)
  await act({ type: 'notifications.save', settings: defaults, version: 2 })
  await enqueueMessage()
  await act(remove, two)
  assert.equal((await act(refresh)).refreshed, false)
  assert.equal((await dispatch(run, options)).accepted, 1)
  assert.equal(calls.at(-1), `/3/device/${second.token}`)
  await act(enable)
  await enqueueMessage()
  await run(sql => sql('delete from sessions where token_hash=$1', [two]))
  const result = await dispatch(run, { env, apns: async () => ({ status: 410 }) })
  assert.deepEqual(result, { skipped: 1, failed: 1, accepted: 0 })
  assert.equal((await center()).apple.devices.length, 0)
  await act(enable)
  await enqueueMessage()
  await run(sql => sql('delete from sessions where token_hash=$1', [one]))
  assert.equal((await dispatch(run, options)).skipped, 1)
  assert.equal((await run(sql => sql('select * from notification_apns_devices'))).length, 0)
  const projected = JSON.stringify([first, await center(), await run(sql => sql('select * from notification_events'))])
  for (const secret of [one, two, device.token, second.token, rotated.token, 'PRIVATE']) assert.ok(!projected.includes(secret))
})

test('session transitions revoke Apple bindings but keep saved preferences', async t => {
  const { device, env } = appleFixture()
  const db = new PGlite()
  t.after(() => db.close())
  await db.transaction(tx => migrate(tx))
  const run = work => db.transaction(tx => work((q, p) => tx.query(q, p).then(r => r.rows)))
  const ctx = sql => ({ sql, demo: false, network: 'public' })
  const sessionA = crypto.randomUUID(), sessionB = crypto.randomUUID()
  const other = crypto.randomUUID()
  const s = fixture()
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  Object.assign(process.env, env)
  await run(async sql => {
    await createNetworkState(sql, 'public', s)
    for (const [id, email] of [[collector.id, 'c@fixture.invalid'], [artist.id, 'a@fixture.invalid']])
      await sql("insert into accounts(id,email,password_hash) values($1,$2,'test')", [id, email])
    await sql("insert into sessions(token_hash,network,actor) values($1,'public',$2)", [sessionA, collector.id])
  })
  await run(sql => actNotifications(s, collector, { type: 'notifications.apnsEnable', device, consent: true }, ctx(sql), sessionA))
  const tuned = structuredClone(defaults)
  tuned.leadHours = 4
  await run(sql => actNotifications(s, collector, { type: 'notifications.save', settings: tuned, version: 0 }, ctx(sql), sessionA))
  const { revokeAppleSessions } = await import('../lib/notifications/devices.mjs')
  await run(sql => revokeAppleSessions(sql, [sessionA]))
  await run(sql => sql('delete from sessions where token_hash=$1', [sessionA]))
  const prefs = await run(sql => sql('select version,settings from notification_preferences where actor=$1', [collector.id]))
  assert.equal(prefs[0].version, 1)
  assert.equal(prefs[0].settings.leadHours, 4)
  assert.equal((await run(sql => sql('select * from notification_apns_devices'))).length, 0)
  await run(sql => sql("insert into sessions(token_hash,network,actor) values($1,'public',$2)", [sessionB, collector.id]))
  const rebound = await run(sql => actNotifications(s, collector, {
    type: 'notifications.apnsEnable', consent: true, device: { ...device, token: 'bb'.repeat(32) },
  }, ctx(sql), sessionB))
  assert.ok(rebound.message)
  await run(sql => sql("insert into sessions(token_hash,network,actor) values($1,'public',$2)", [other, artist.id]))
  const borrowed = 'aa'.repeat(32)
  await run(sql => actNotifications(s, artist, {
    type: 'notifications.apnsEnable', consent: true, device: { ...device, token: borrowed },
  }, ctx(sql), other))
  await run(sql => revokeAppleSessions(sql, [other]))
  await run(sql => sql('delete from sessions where token_hash=$1', [other]))
  assert.equal((await run(sql => sql('select * from notification_apns_devices where token=$1', [borrowed]))).length, 0)
  const [current] = await run(sql => sql('select id from notification_apns_devices where session_hash=$1', [sessionB]))
  const stolen = await run(sql => actNotifications(s, collector, {
    type: 'notifications.unsubscribe', channel: 'apns', deviceId: current.id,
  }, ctx(sql), sessionB))
  assert.ok(stolen.message)
  const reclaimed = await run(sql => actNotifications(s, collector, {
    type: 'notifications.apnsEnable', consent: true, device: { ...device, token: borrowed },
  }, ctx(sql), sessionB))
  assert.ok(reclaimed.message)
  assert.equal((await run(sql => sql('select actor from notification_apns_devices where token=$1', [borrowed])))[0].actor,
    collector.id)
})
