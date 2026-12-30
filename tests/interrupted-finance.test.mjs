// node --test tests/interrupted-finance.test.mjs (Node >=22.15)
// Real React lifecycle, HTTP route and PGlite. No sockets or payment provider.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, before, test } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { NextRequest } from 'next/server.js'
import useSessionRefresh from '../app/useSessionRefresh.js'
import { transaction } from '../lib/db.mjs'
import { issueInvite } from '../lib/privacy/tokens.mjs'
import { financeAnalytics } from '../lib/finance.mjs'
import { today } from '../lib/finance/expenses.mjs'

const uuid = () => crypto.randomUUID()
const origin = 'http://127.0.0.1'
const endpoint = `${origin}/api`
const noop = () => {}
let POST

before(async () => {
  delete process.env.DATABASE_URL
  delete process.env.CURSOR_APP_ID
  delete process.env.STRIPE_TEST_SECRET_KEY
  process.env.BACKPIECE_DB = `memory://interrupted-${uuid()}`
  // Plain Node ESM needs the extension Next normally resolves for the route.
  const hook = registerHooks({
    resolve: (name, ctx, next) => next(name === 'next/server' ? 'next/server.js' : name, ctx),
  })
  try {
    POST = (await import('../app/api/route.js')).POST
  } finally {
    hook.deregister()
  }
  await transaction(sql => sql('select 1')) // initialize PGlite before installing window
})
after(async () => (await globalThis.backpieceLocal)?.close())

async function api(user, type, fields = {}) {
  const headers = { 'X-Backpiece': '1', 'X-Backpiece-Client': 'mobile', 'Content-Type': 'application/json' }
  if (user) headers.Authorization = `Bearer ${user.token}`
  const body = JSON.stringify({ type, actor: user?.id, ...fields })
  const res = await POST(new NextRequest(endpoint, { method: 'POST', headers, body }))
  const data = await res.json()
  assert.equal(res.status, 200, `${type}: ${data.error}`)
  return data
}

async function register(role) {
  const handle = `qa_${uuid().slice(0, 8)}`
  const email = `${handle}@example.invalid`
  const invite = await transaction(sql => issueInvite(sql, email))
  const data = await api(null, 'register', {
    role, name: handle, handle, email, password: uuid(), adult: 'yes', invite: invite.token,
  })
  assert.equal(data.state.stripe.mode, 'simulation')
  return { id: data.state.me, token: data.mobileSession }
}

// Remount the actual hook with a fresh React tree, retaining only device storage
// and the session. A null component needs event targets but no rendered DOM.
function device(t) {
  const values = new Map()
  const notices = [], requests = [], pending = []
  let root, client, user, fault, deliver
  const document = { nodeType: 9, addEventListener: noop, removeEventListener: noop }
  const window = {
    ...document, document, HTMLIFrameElement: class {}, __BACKPIECE_API_ORIGIN__: origin,
    webkit: { messageHandlers: { backpiece: { postMessage: async () => ({ token: user.token }) } } },
  }
  document.defaultView = window
  const localStorage = {
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: k => values.delete(k),
  }
  t.after(async () => { await act(() => root?.unmount()) })
  for (const [key, value] of Object.entries({ document, window, localStorage, IS_REACT_ACT_ENVIRONMENT: true })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  function App() {
    client = useSessionRefresh(message => notices.push(message), noop)
    return null
  }

  class Interruption extends Error {}
  async function transport(url, options) {
    assert.equal(url, endpoint)
    const { type, requestId } = JSON.parse(options.body)
    const entry = { type, requestId }
    requests.push(entry)
    const send = async () => {
      const response = await POST(new NextRequest(url, options))
      entry.status = response.status
      entry.result = (await response.clone().json()).result
      return response
    }
    if (type === 'client.operationStatus' && fault === 'offline') throw new Interruption('Lookup offline')
    const interrupt = type === fault?.type ? fault.mode : null
    if (interrupt === 'delay') {
      deliver = send
      throw new Interruption('Original request still in flight')
    }
    const response = await send()
    if (interrupt === 'lose') throw new Interruption('Response lost')
    return response
  }
  t.mock.method(globalThis, 'fetch', (...args) => {
    const request = transport(...args)
    pending.push(request)
    return request
  })

  // React's effect starts an async open, which can in turn start status lookups.
  // Drain actual promises, not a fixed number of ticks or a network delay.
  async function run(work, failure) {
    fault = failure
    await act(work)
    while (pending.length) {
      await act(async () => {
        for (const result of await Promise.allSettled(pending.splice(0))) {
          if (result.status === 'rejected' && !(result.reason instanceof Interruption)) throw result.reason
        }
      })
    }
    fault = null
    assert.ok(requests.every(r => !(r.status >= 500)), 'unexpected HTTP server error')
  }
  async function mount(account, failure) {
    user = account
    notices.length = 0
    await run(() => {
      root?.unmount()
      root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener: noop })
      root.render(createElement(App))
    }, failure)
    assert.equal(client.s?.me, user.id, notices.join('; '))
  }
  async function submit(type, fields, failure) {
    const index = requests.length
    await run(async () => { await client.act(type, fields) }, { type, mode: failure })
    return requests.slice(index).find(r => r.type === type)
  }
  return {
    mount, submit, requests, notices, deliver: () => deliver(),
    get state() { return client.s },
  }
}

async function fixture(t, deposit = 0) {
  const artist = await register('artist'), buyer = await register('collector')
  const { result: { id } } = await api(buyer, 'project.consult', {
    artist: artist.id, title: 'Test piece', placement: 'Arm', description: 'Synthetic',
  })
  await api(artist, 'project.accept', { id, price: 1000, estimated: 3, deposit })
  const phone = device(t)
  const read = async () => (await api(artist, 'open')).state
  return { artist, buyer, id, phone, read }
}

const payment = (project, purpose, amountCents, version, extra = {}) =>
  ({ mode: 'simulation', project, purpose, amountCents, version, scenario: 'success', ...extra })
// Projects.Form and commercial.useAction each generate an intent per mount.
const form = fields => ({ ...fields, checkoutIntent: uuid() })
const expense = project => form({ project, date: today(), category: 'Ink', vendor: 'QA', amountCents: 7500 })

test('lost checkout replies reconcile the original operations and the $725 reference net', async t => {
  const { artist, buyer, id, phone, read } = await fixture(t, 200)
  const studio = await register('studio')
  const roster = { artist: artist.id, studio: studio.id }
  await api(studio, 'business.studio.invite', { ...roster, kind: 'resident' })
  await api(artist, 'business.studio.accept', { ...roster, scheduling: true })
  await api(artist, 'commercial.agreement', { studio: studio.id, model: 'percentage', basisPoints: 3000, tips: false })
  await api(buyer, 'stripe.pay', { ...payment(id, 'deposit', 20000, 0), requestId: uuid() })
  const { state } = await api(artist, 'project.offer', { id, minutes: 180, amount: 450 })
  const offer = state.projects[0].offers[0].id
  await phone.mount(buyer)
  const block = await phone.submit('stripe.pay', payment(id, 'hours', 45000, 1, { minutes: 180, offer }), 'lose')
  await phone.mount(buyer)
  assert.equal(phone.state.projects[0].balance, 180)
  await phone.mount(artist)
  const supplies = await phone.submit('commercial.expense', expense(id), 'lose')
  assert.equal((await phone.submit('project.note', form({ id, note: 'Unrelated' }))).status, 200)
  const session = await phone.submit('project.session', form({
    id, ledgerSize: 2, minutes: 180, used: 180, finish: true, method: 'cash',
    paymentCents: 35000, tipCents: 10000, receipt: true,
  }), 'lose')
  await phone.mount(artist)
  for (const write of [block, supplies, session]) {
    assert.equal(write.status, 200)
    assert.ok(phone.requests.some(r => r.type === 'client.operationStatus' &&
      r.requestId === write.requestId && r.result?.committed), `missing original ${write.type} confirmation`)
  }
  const { finance, commercial, projects } = await read()
  const { totals } = financeAnalytics(finance, commercial, { period: 'year' }).current
  assert.deepEqual([totals.cashCents, totals.commissionCents, totals.expenseCents, totals.takeHomeCents],
    [110000, 30000, 7500, 72500])
  assert.deepEqual([projects[0].sessions.length, projects[0].balance], [1, 0])
  const receipts = (await api(buyer, 'open')).state.commercial.documents
  assert.deepEqual(receipts.map(r => [r.paidCents, r.dueCents, r.bankAppliedCents, r.depositAppliedCents, r.tipCents]),
    [[110000, 0, 45000, 20000, 10000]])
})

test('an explicitly new block after recovery is not mistaken for a retry', async t => {
  const { buyer, id, phone, read } = await fixture(t)
  await phone.mount(buyer)
  const block = payment(id, 'hours', 18000, 0, { minutes: 60 })
  await phone.submit('stripe.pay', block, 'lose')
  await phone.mount(buyer)
  assert.equal(phone.state.projects[0].balance, 60)
  await phone.submit('stripe.pay', { ...block, version: 1, newFinancialOperation: true })
  assert.equal((await read()).projects[0].balance, 120)
})

test('a late expense after a negative lookup and a remounted retry count only once', async t => {
  const { artist, id, phone, read } = await fixture(t)
  await phone.mount(artist)
  const original = await phone.submit('commercial.expense', expense(id), 'delay')
  await phone.mount(artist)
  assert.ok(phone.requests.some(r => r.type === 'client.operationStatus' &&
    r.requestId === original.requestId && r.result?.committed === false))
  assert.equal((await phone.deliver()).status, 200)
  await phone.submit('commercial.expense', expense(id))
  assert.deepEqual((await read()).commercial.expenses.map(e => e.amountCents), [7500])
})

for (const type of ['project.collect', 'project.session']) {
  test(`${type}: failed status lookup must not double-apply a remounted retry`, async t => {
    const { artist, buyer, id, phone, read } = await fixture(t)
    await api(buyer, 'stripe.pay', { ...payment(id, 'hours', 36000, 0, { minutes: 120 }), requestId: uuid() })
    await phone.mount(artist)
    const fields = () => form({
      id, ledgerSize: phone.state.projects[0].ledger.length, method: 'cash',
      ...(type === 'project.session' ? { minutes: 60, used: 60 } : { tipCents: 10000 }),
    })
    const first = await phone.submit(type, fields(), 'lose')
    assert.equal(first.status, 200)
    await phone.mount(artist, 'offline')
    assert.ok(phone.requests.some(r => r.type === 'client.operationStatus' && r.requestId === first.requestId))
    // No explicit new sale. Blocking, resolving, or idempotently replaying is safe.
    await phone.submit(type, fields())
    const { projects: [p] } = await read()
    if (type === 'project.session') assert.deepEqual([p.sessions.length, p.balance], [1, 60])
    else assert.equal(p.ledger.reduce((sum, line) => sum + line.tipCents, 0), 10000)
  })
}

test('switching artists isolates pending work without making a lost manual tip repeatable', async t => {
  const { artist, id, phone, read } = await fixture(t)
  const other = await register('artist')
  const tip = { id, kind: 'tip', method: 'cash', amountCents: 10000, note: 'Manual tip' }
  await phone.mount(artist)
  const first = await phone.submit('finance.record', tip, 'lose')
  assert.equal(first.status, 200)
  await phone.mount(other)
  assert.deepEqual(phone.state.finance.transactions, [])
  const status = await api(other, 'client.operationStatus', { requestId: first.requestId })
  assert.ok(!status.result.committed)
  await phone.mount(artist, 'offline')
  await phone.submit('finance.record', tip)
  assert.deepEqual((await read()).projects[0].ledger.map(line => line.tipCents), [10000])
})

test('a recorded decline is not a saved payment', async t => {
  const { buyer, id, phone } = await fixture(t)
  await phone.mount(buyer)
  const decline = payment(id, 'hours', 18000, 0, { minutes: 60, scenario: 'decline' })
  await phone.submit('stripe.pay', decline, 'lose')
  await phone.mount(buyer)
  assert.equal(phone.state.stripe.payments[0].status, 'failed')
  assert.equal(phone.state.projects[0].balance, 0)
  assert.doesNotMatch(phone.notices.join('\n'), /already saved|payment (was )?successful/i)
})