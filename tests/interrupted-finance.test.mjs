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
  const password = uuid()
  const invite = await transaction(sql => issueInvite(sql, email))
  const data = await api(null, 'register', {
    role, name: handle, handle, email, password, adult: 'yes', invite: invite.token,
  })
  assert.equal(data.state.stripe.mode, 'simulation')
  return { id: data.state.me, token: data.mobileSession, email, password, viewer: data.viewer }
}

// Remount the actual hook with a fresh React tree, retaining only device storage
// and the session. A null component needs event targets but no rendered DOM.
function device(t) {
  const values = new Map()
  const notices = [], requests = [], pending = []
  let root, client, user, fault, deliver, decision
  const document = { nodeType: 9, addEventListener: noop, removeEventListener: noop }
  const window = {
    ...document, document, HTMLIFrameElement: class {}, __BACKPIECE_API_ORIGIN__: origin,
    webkit: { messageHandlers: { backpiece: { postMessage: async message => {
      if (message.action === 'sessionWrite') user = { ...user, token: message.token }
      if (message.action === 'sessionClear') user = { ...user, token: '' }
      return { ok: true, token: user.token }
    } } } },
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
    client = useSessionRefresh(message => notices.push(message), noop, () => decision)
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
      const data = await response.clone().json()
      entry.mobileRevoke = !!data.mobileRevoke
      entry.issued = !!data.mobileSession
      entry.result = data.result
      entry.unchanged = data.unchanged
      entry.revision = data.revision
      entry.viewer = data.viewer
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
    if (interrupt === 'truncate') return new Response('{', { status: 200 })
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
  async function submit(type, fields, failure, choice = 'cancel') {
    const index = requests.length
    decision = choice
    await run(async () => { await client.act(type, fields) }, { type, mode: failure })
    return requests.slice(index).find(r => r.type === type)
  }
  return {
    mount, submit, requests, notices, deliver: () => deliver(),
    hasCredential: token => !!token && user.token === token,
    reconnect: () => run(() => client.reconnect()),
    review: write => run(() => client.acknowledge(write.requestId)),
    get state() { return client.s },
    outcome: write => client.recovery.find(item => item.requestId === write.requestId),
  }
}

test('bundled demo role switches keep the same valid credential through refresh and remount', async t => {
  const initial = await api(null, 'open')
  assert.equal(initial.state.me, 'collector')
  const token = initial.mobileSession
  const phone = device(t)
  await phone.mount({ id: 'collector', token })
  for (const role of ['artist', 'studio', 'collector', 'artist']) {
    const change = await phone.submit('demo', { role })
    assert.equal(change.status, 200)
    assert.equal(change.result.role, role)
    assert.equal(change.mobileRevoke, false)
    assert.equal(change.issued, false)
    assert.ok(phone.hasCredential(token))
    await phone.reconnect()
    assert.equal(phone.state.me, role)
    assert.ok(phone.hasCredential(token))
    await phone.mount({ id: role, token })
  }
  const replacement = await api({ token: uuid() }, 'demo', { role: 'artist' })
  assert.ok(replacement.mobileSession && !replacement.mobileRevoke)
})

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
  await phone.mount(artist)
  const agreement = await phone.submit('commercial.agreement', {
    studio: studio.id, model: 'percentage', basisPoints: 3000, tips: false,
  }, 'lose')
  const grant = await phone.submit('commercial.grant', { agreement: agreement.result.id, enabled: true }, 'lose')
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
  for (const write of [agreement, grant, block, supplies, session]) {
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
  const login = await api(other, 'login', { email: artist.email, password: artist.password })
  assert.notEqual(login.viewer, artist.viewer)
  const returned = { id: artist.id, token: login.mobileSession }
  await phone.mount(returned)
  assert.equal(phone.outcome(first).status, 'succeeded')
  await phone.mount(returned)
  assert.equal(await phone.submit('finance.record', tip), undefined)
  assert.deepEqual((await read()).projects[0].ledger.map(line => line.tipCents), [10000])
  assert.equal(phone.requests.filter(r => r.type === 'finance.record').length, 1)
  await phone.review(first)
  await phone.mount(returned)
  assert.equal(phone.outcome(first), undefined)
  const second = await phone.submit('finance.record', { ...tip, amountCents: 700 })
  assert.notEqual(second.requestId, first.requestId)
  assert.deepEqual((await read()).projects[0].ledger.map(line => line.tipCents), [10000, 700])
})

test('Reconnect checks an unknown ID even if the Artist snapshot is unchanged', async t => {
  const demo = await api(null, 'demo', { role: 'artist' })
  const artist = { id: demo.state.me, token: demo.mobileSession }
  const phone = device(t)
  await phone.mount(artist)
  const first = await phone.submit('commercial.expense', expense(''), 'lose')
  await phone.mount(artist, 'offline')
  assert.equal(phone.outcome(first).status, 'unknown')
  const before = phone.requests.length
  await phone.reconnect()
  const checked = phone.requests.slice(before)
  assert.equal(checked[0].unchanged, true)
  assert.deepEqual(checked.map(r => r.type), ['open', 'client.operationStatus'])
  assert.equal(checked[1].requestId, first.requestId)
  assert.equal(phone.outcome(first).status, 'succeeded')
  assert.equal(phone.state.me, 'artist')
  assert.equal(phone.requests.filter(r => r.type === 'commercial.expense').length, 1)
  const poll = await phone.submit('open', { since: checked[1].revision })
  assert.equal(poll.unchanged, true)
  assert.equal(phone.requests.at(-1), poll, 'an idle poll must not start more lookups')
})

test('in-place bundled login checks only the returning account after session rotation', async t => {
  const { artist, buyer, id, phone, read } = await fixture(t)
  const tip = { id, kind: 'tip', method: 'cash', amountCents: 10000, note: 'Manual tip' }
  await phone.mount(artist)
  const scope = phone.state.financialAccount
  const first = await phone.submit('finance.record', tip, 'lose')
  await phone.mount(buyer)
  assert.equal(phone.outcome(first), undefined)
  const block = await phone.submit('stripe.pay', payment(id, 'hours', 18000, 1, { minutes: 60 }), 'lose')
  assert.equal(block.status, 200)
  const before = phone.requests.length
  await phone.submit('login', { email: artist.email, password: artist.password })
  assert.equal(phone.state.me, artist.id)
  assert.equal(phone.state.financialAccount, scope)
  const checked = phone.requests.slice(before)
  assert.deepEqual(checked.map(r => r.type), ['login', 'client.operationStatus'])
  assert.notEqual(checked[0].viewer, artist.viewer)
  assert.equal(checked[1].viewer, checked[0].viewer)
  assert.equal(checked[1].requestId, first.requestId)
  assert.equal(phone.outcome(first).status, 'succeeded')
  assert.equal(phone.outcome(block), undefined)
  assert.equal(await phone.submit('finance.record', tip), undefined)
  assert.deepEqual((await read()).projects[0].ledger.map(line => line.tipCents), [10000, 0])
  await phone.mount(buyer)
  assert.equal(phone.outcome(block).status, 'succeeded')
  assert.equal(phone.outcome(first), undefined)
})

test('a recorded decline is not a saved payment', async t => {
  const { buyer, id, phone } = await fixture(t)
  await phone.mount(buyer)
  const decline = payment(id, 'hours', 18000, 0, { minutes: 60, scenario: 'decline' })
  const first = await phone.submit('stripe.pay', decline, 'lose')
  await phone.mount(buyer)
  assert.equal(phone.state.stripe.payments[0].status, 'failed')
  assert.equal(phone.state.projects[0].balance, 0)
  assert.equal(phone.outcome(first).status, 'failed')
  assert.doesNotMatch(phone.notices.join('\n'), /already saved|payment (was )?successful/i)
  const purchase = await phone.submit('stripe.pay', { ...decline, scenario: 'success' })
  assert.notEqual(purchase.requestId, first.requestId)
  assert.equal(phone.state.projects[0].balance, 60)
})

test('an undelivered block cannot borrow the result of a different sale', async t => {
  const { buyer, id, phone, read } = await fixture(t)
  await phone.mount(buyer)
  const first = await phone.submit('stripe.pay', payment(id, 'hours', 18000, 0, { minutes: 60 }), 'delay')
  await phone.mount(buyer)
  assert.equal(phone.outcome(first).status, 'unknown')
  const block = payment(id, 'hours', 36000, 0, { minutes: 120 })
  assert.equal(await phone.submit('stripe.pay', block), undefined)
  const next = await phone.submit('stripe.pay', block, 'lose', 'new')
  assert.notEqual(first.requestId, next.requestId)
  const late = await phone.deliver()
  assert.equal(late.status, 400)
  assert.match((await late.json()).error, /payments changed/i)
  await phone.mount(buyer)
  assert.equal(phone.outcome(first).status, 'unknown')
  assert.equal(phone.outcome(next).status, 'succeeded')
  assert.equal((await read()).projects[0].balance, 120)
  const another = await phone.submit('stripe.pay', { ...block, version: 1 }, null, 'new')
  assert.notEqual(another.requestId, next.requestId)
  assert.equal((await read()).projects[0].balance, 240)
})

test('two expenses can settle independently; refresh looks up both without submitting either', async t => {
  const { artist, id, phone, read } = await fixture(t)
  await phone.mount(artist)
  const original = await phone.submit('commercial.expense', expense(id), 'delay')
  await phone.mount(artist, 'offline')
  const other = { ...expense(id), vendor: 'Other supplier', amountCents: 2500 }
  assert.equal(await phone.submit('commercial.expense', other), undefined)
  const second = await phone.submit('commercial.expense', other, 'lose', 'new')
  assert.notEqual(original.requestId, second.requestId)
  assert.doesNotMatch(localStorage.getItem('backpiece.pending-operations'), /Other supplier|amountCents|vendor/)
  assert.equal((await phone.deliver()).status, 200)
  assert.equal(await phone.submit('commercial.expense', expense(id), null, 'refresh'), undefined)
  for (const item of [original, second]) assert.equal(phone.outcome(item).status, 'succeeded')
  assert.equal(phone.requests.filter(r => r.type === 'commercial.expense').length, 2)
  assert.deepEqual((await read()).commercial.expenses.map(e => e.amountCents).sort(), [2500, 7500])
})

test('refund, fully refunded purchase and saved offer report their own effects', async t => {
  const { artist, buyer, id, phone } = await fixture(t)
  await phone.mount(buyer)
  const paid = await phone.submit('stripe.pay', payment(id, 'hours', 18000, 0, { minutes: 60 }), 'lose')
  await phone.mount(artist)
  const refund = await phone.submit('stripe.refund', {
    payment: paid.result.payment, amountCents: 18000, refundedCents: 0,
  }, 'lose')
  const offer = await phone.submit('project.offer', { id, amount: 150, minutes: 60 }, 'lose')
  await phone.mount(artist)
  assert.equal(phone.state.projects[0].balance, 0)
  assert.equal(phone.outcome(refund).kind, 'refund')
  assert.equal(phone.outcome(refund).status, 'succeeded')
  assert.equal(phone.outcome(offer).kind, 'offer')
  assert.equal(phone.outcome(offer).status, 'succeeded')
  assert.equal((await api(buyer, 'client.operationStatus', { requestId: refund.requestId })).result.effect, 'none')
  await phone.mount(buyer)
  assert.equal(phone.outcome(paid).status, 'refunded')
})

test('a flash hold is pending, separate designs do not conflict and confirmation resolves both IDs', async t => {
  const demo = await api(null, 'open')
  const user = { id: demo.state.me, token: demo.mobileSession }
  const phone = device(t)
  await phone.mount(user)
  const posts = phone.state.posts.filter(p => p.kind === 'flash' && p.deposit > 0 && !p.claimedBy)
  const reserve = post => phone.submit('stripe.pay', {
    post: post.id, mode: 'simulation', purpose: 'flashDeposit', priceCents: Math.round(post.price * 100),
    amountCents: Math.round(post.deposit * 100), placement: 'Arm', description: 'Synthetic',
  }, 'lose')
  const hold = await reserve(posts[0])
  await phone.mount(user)
  assert.equal(phone.outcome(hold).status, 'pending')
  const other = await reserve(posts[1])
  assert.notEqual(hold.requestId, other.requestId)
  const confirmation = await phone.submit('stripe.confirm', { payment: hold.result.payment }, 'lose')
  await phone.submit('open')
  for (const item of [hold, confirmation]) assert.equal(phone.outcome(item).status, 'succeeded')
  assert.equal(phone.outcome(other).status, 'pending')
  const cancel = await phone.submit('stripe.cancel', { payment: other.result.payment }, 'lose')
  await phone.mount(user)
  assert.equal(phone.outcome(other).status, 'failed')
  assert.equal(phone.outcome(cancel).kind, 'cancellation')
})

test('truncated success preserves the last snapshot, while definitive validation does not stay pending', async t => {
  const { artist, id, phone } = await fixture(t)
  await phone.mount(artist)
  const fields = { id, method: 'cash', tipCents: 700, ledgerSize: 0 }
  const lost = await phone.submit('project.collect', fields, 'truncate')
  assert.equal(phone.state.me, artist.id)
  assert.equal(phone.outcome(lost).status, 'unknown')
  await phone.submit('open')
  assert.equal(phone.outcome(lost).status, 'succeeded')
  assert.deepEqual(phone.state.projects[0].ledger.map(e => e.tipCents), [700])
  const stale = await phone.submit('project.collect', fields, null, 'new')
  assert.equal(stale.status, 400)
  await phone.mount(artist)
  assert.equal(phone.outcome(stale), undefined)
})