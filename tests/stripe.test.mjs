import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { migrate } from '../scripts/migrate.mjs'
import { createNetworkState, loadNetwork, saveNetwork } from '../lib/storage/network.mjs'
import { checkoutSession, postTransaction, projectFinance, publicLedger } from '../lib/finance.mjs'
import { actStripe, guardStripe, stripeJob, viewStripe } from '../lib/stripe.mjs'
import {
  connectPrepEnabled, displaySlotLabel, metadataMatches, previewConnectRequest, registerTestRecipient,
  resolveRouting, routingMetadata,
} from '../lib/stripe/connect.mjs'
import { provider, stripeReady } from '../lib/stripe/provider.mjs'
import { applyStripe, finishStripe, settleStripe, webhook } from '../lib/stripe/settle.mjs'

const collector = { id: 'buyer', role: 'collector', handle: 'buyer' }
const other = { id: 'other', role: 'collector', handle: 'other' }
const artist = { id: 'owner', role: 'artist', rate: 100, handle: 'owner', followers: [] }
const network = 'public'
// Synthetic credentials used only with local mock transports.
const env = { STRIPE_TEST_SECRET_KEY: 'sk_test_' + 'fixture'.repeat(3), STRIPE_TEST_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(3) }
const stripe = { network, env }
const prep = { network, env: { ...env, STRIPE_CONNECT_TEST_PREP: '1' } }
const simulation = { network, env: {} }
function fixture() {
  return {
    users: [collector, other, artist], payments: [], messages: [], notifications: [],
    projects: [{ id: 'work', title: 'Test design', artist: artist.id, collector: collector.id, kind: 'consult',
      status: 'active', price: 500, rate: 100, paid: 0, deposit: 100, balance: 0, created: new Date().toISOString(),
      ledger: [], sessions: [], timeline: [], materials: [], aftercare: [], appointments: [], offers: [] }],
    posts: [{ id: 'flash', kind: 'flash', price: 400, deposit: 100, author: artist.id,
      title: 'Test flash', placement: 'Arm', privacy: 'public', image: '/flash/test.webp', exclusive: true }],
  }
}
const pay = (overrides = {}) => ({
  type: 'stripe.pay', requestId: randomUUID(), project: 'work', version: 0,
  mode: 'simulation', purpose: 'partial', amountCents: 10000, ...overrides,
})
const flash = (fields = {}) => pay({ project: undefined, purpose: 'flashDeposit', post: 'flash', priceCents: 40000, ...fields })
const action = (type, payment, extra = {}) => ({ type: `stripe.${type}`, payment, requestId: randomUUID(), ...extra })
const refund = (payment, amountCents, refundedCents = 0) => action('refund', payment, { amountCents, refundedCents })
const metadata = (p) => ({
  bp_network: network, bp_payment: p.id, bp_attempt: p.attempt,
  ...(p.routing?.mode && p.routing.mode !== 'platform' ? {
    bp_payee_artist: p.routing.frozen?.artist || p.routing.artist,
    bp_connect_mode: p.routing.mode,
    bp_commercial_authority: 'finance',
    bp_connect_exec: 'inactive',
    bp_payee_studio: p.routing.frozen?.studio || p.routing.studio || undefined,
    bp_connect_label: p.routing.label,
    ...(p.routing.mapId ? { bp_connect_map_id: p.routing.mapId } : {}),
  } : {}),
})
const intent = (p, fields = {}) => ({
  object: 'payment_intent', id: 'pi_fixture', livemode: false, amount: p.amountCents, amount_received: p.amountCents,
  currency: 'usd', status: 'succeeded', metadata: metadata(p), ...fields,
})
const refundObject = (p, fields = {}) => ({
  object: 'refund', id: 're_fixture', payment_intent: p.intent, currency: 'usd', amount: p.refunds.at(-1).amountCents,
  metadata: { ...metadata(p), bp_refund: p.refunds.at(-1).id }, status: 'succeeded', ...fields,
})
const submit = (s, a, me = collector, ctx = simulation) => actStripe(s, me, a, ctx)
const start = (s, fields) => submit(s, pay({ ...fields, mode: 'stripe' }), collector, stripe)

test('Connect prep is default-off; opt-in uses display labels, mapping, preview, and frozen recipient', async () => {
  const s = fixture()
  s.studios = [{ id: 'lab', members: [{ artist: artist.id }] }]
  s.projects[0].studio = 'lab'
  assert.equal(connectPrepEnabled({}), false)
  const off = resolveRouting(s, { artist: artist.id, project: 'work', env: {} })
  assert.equal(off.mode, 'platform')
  assert.equal(off.label, '')
  const on = resolveRouting(s, { artist: artist.id, project: 'work', env: prep.env })
  assert.equal(on.mode, 'studio')
  assert.equal(on.label, displaySlotLabel('studio', 'lab'))
  assert.match(on.label, /^bp-slot-studio-/)
  s.projects[0].studio = 'other'
  assert.throws(() => resolveRouting(s, { artist: artist.id, project: 'work', env: prep.env }), /roster/)
  s.projects[0].studio = 'lab'
  const meta = routingMetadata({ ...on, frozen: { artist: artist.id, studio: 'lab' } })
  assert.equal(meta['metadata[bp_commercial_authority]'], 'finance')
  assert.equal(meta['metadata[bp_connect_exec]'], 'inactive')
  assert.match(meta['metadata[bp_connect_label]'], /^bp-slot-/)
  assert.throws(() => submit(s, { ...pay(), recipient: 'acct_test_fake' }), /Backpiece only/)
  registerTestRecipient(s, artist, {
    env: prep.env, recipient: 'acct_test_fixture001', studio: 'lab',
  })
  submit(s, pay({ version: 0, amountCents: 5000, mode: 'stripe' }), collector, prep)
  const p = s.payments[0]
  assert.equal(p.routing.mode, 'studio')
  assert.ok(p.routing.frozen)
  assert.equal(p.routing.frozen.studio, 'lab')
  const frozen = structuredClone(p.routing)
  s.studios[0].members = []
  let body = ''
  await provider(prep.env, async (_, req) => {
    body = req.body.toString()
    return Response.json(intent(p))
  }).process({ network, payment: p })
  assert.match(body, /bp_connect_label/)
  assert.doesNotMatch(body, /transfer_data|on_behalf_of|application_fee|acct_test_/)
  const preview = previewConnectRequest(s, p, prep.env)
  assert.equal(preview.displayOnly, true)
  assert.equal(preview.execution, 'disabled')
  assert.equal(preview.mappedRecipient, 'acct_test_fixture001')
  assert.equal(preview.wouldSendIfActivated.payment_intent.transfer_data.destination, 'acct_test_fixture001')
  assert.ok(preview.inactive?.length || preview.capability?.inactive?.length)
  applyStripe(s, network, p.id, intent(p, { metadata: { ...metadata(p), bp_connect_label: 'bp-slot-studio-deadbeefdeadbeef' } }))
  assert.equal(p.status, 'processing')
  applyStripe(s, network, p.id, intent(p))
  assert.equal(p.status, 'paid')
  assert.deepEqual(p.routing, frozen)
  const viaApi = submit(s, { type: 'stripe.connect.preview', payment: p.id }, artist, prep)
  assert.equal(viaApi.preview.mappedRecipient, 'acct_test_fixture001')
})

test('absent, mixed and live credentials never dispatch; Stripe fixtures send no Connect transfer data', async () => {
  const s = fixture()
  let calls = 0
  const send = async (url, req) => {
    calls++
    assert.equal(url, 'https://api.stripe.com/v1/payment_intents')
    assert.equal(req.body.get('payment_method'), 'pm_card_visa')
    assert.equal(req.body.get('confirm'), 'true')
    assert.equal(req.body.get('amount'), '10000')
    assert.equal(req.redirect, 'error')
    assert.match(req.headers['Idempotency-Key'], /^bp:pay:/)
    assert.doesNotMatch(req.body.toString(), /destination|transfer|account|email|buyer|owner|=work|fixture/)
    return Response.json(intent(s.payments[0]))
  }
  const job = start(s, {})[stripeJob]
  for (const bad of [{}, { ...env, STRIPE_TEST_SECRET_KEY: 'sk_live_' + 'fixture'.repeat(3) },
      { ...env, STRIPE_TEST_WEBHOOK_SECRET: '' }]) {
    assert.equal(stripeReady(bad), false)
    assert.equal(viewStripe(s, collector, { env: bad }).stripe.mode, 'simulation')
    await assert.rejects(provider(bad, send).process(job), /not configured/)
  }
  assert.equal(calls, 0)
  await provider(env, send).process(job)
  assert.equal(calls, 1)
  await assert.rejects(provider(env, send).process({ ...job, payment: { ...job.payment, started: new Date(0).toISOString() } }), /Awaiting/)
  assert.throws(() => submit(fixture(), pay({ mode: 'stripe' })), /mode changed/)
  assert.throws(() => submit(fixture(), pay(), collector, stripe), /mode changed/)
})

test('consult and tattoo deposits, partial payments, final and tip share the signed ledger, retries do not double credit', () => {
  for (const kind of ['consult','tattoo']) {
    const s = fixture(), p = s.projects[0]
    p.kind = kind
    p.status = 'accepted'
    const first = pay({ purpose: 'deposit' })
    assert.throws(() => submit(s, { ...first, amountCents: 9999 }), /amount changed/)
    const result = submit(s, first)
    assert.equal(p.status, 'active')
    assert.equal(result.status, 'paid')
    assert.deepEqual(submit(s, first), result)
    assert.throws(() => submit(s, { ...first, purpose: 'partial' }), /already in use/)
    assert.throws(() => submit(s, pay()), /Payments changed/)
    submit(s, pay({ version: 1, amountCents: 5099 }))
    submit(s, pay({ version: 2, purpose: 'final', amountCents: 34901 }))
    submit(s, pay({ version: 3, purpose: 'tip', amountCents: 1234 }))
    const account = projectFinance(p)
    assert.deepEqual([account.balanceCents, account.paidCents, account.tipCents, account.cashCents], [0,50000,1234,51234])
    assert.ok(publicLedger(p).every((line) => line.managed && !line.reference && !line.idempotencyKey))
    assert.throws(() => guardStripe(s, artist, { type:'project.correct', id:p.id, entry:p.ledger[0].id }), /receipt/)
    assert.equal(viewStripe(s, other).stripe.payments.length, 0)
    assert.equal(viewStripe(s, artist).stripe.payments.length, 4)
  }
})

test('reject invalid, excess, stale, duplicate-session and unauthorized charges before provider dispatch', () => {
  const s = fixture(), p = s.projects[0]
  p.offers.push({ id:'over', amount:501, minutes:60, status:'open' })
  assert.throws(() => start(s, { purpose:'hours', minutes: 315, amountCents: 52500 }), /exceeds/)
  assert.throws(() => start(s, { purpose:'hours', offer:'over', amountCents:50100 }), /exceeds/)
  assert.throws(() => start(s, { purpose:'hours', minutes:120, amountCents:100 }), /amount changed/)
  assert.throws(() => submit(s, pay(), other), /unavailable/)
  assert.throws(() => submit(s, pay(), artist), /collector/)
  for (const amountCents of [0, 1.2, -100, 50001, '200']) assert.throws(() => start(s, { amountCents }))
  assert.equal(s.payments.length, 0)
  postTransaction(p, { kind: 'payment', amountCents: 40100, author: artist.id })
  assert.throws(() => start(s, { purpose:'hours', minutes:60 }), /Payments changed/)
  assert.throws(() => start(s, { version:1, purpose:'hours', minutes:60 }), /exceeds/)
  const result = start(s, { version:1, amountCents:5000 })
  assert.ok(result[stripeJob])
  assert.throws(() => start(s, { version:1, amountCents:5000 }), /existing payment/)
  for (const type of ['finance.record','project.session','project.cancel','project.pay'])
    assert.throws(() => guardStripe(s, artist, { type, id:'work' }), /in progress/)
  assert.equal(p.ledger.length, 1)
  assert.throws(() => submit(s, action('settle', result.payment, { status:'paid' })), /Unknown/)
  assert.throws(() => submit(s, action('reconcile', result.payment), other, stripe), /unavailable/)
  assert.doesNotMatch(JSON.stringify([result, viewStripe(s,collector,stripe)]), /bp_attempt|sk_test|pi_fixture|attempt|requestId/)
})

test('Hour Bank cannot charge for already delivered but unpaid work or existing prepaid lots', () => {
  const s = fixture(), p = s.projects[0]
  checkoutSession(p, { id:'sitting', minutes:180, created:new Date().toISOString() }, { chargeCents:30000 })
  postTransaction(p, { kind:'purchase', author:artist.id, amountCents:10000, minutes:60 })
  const account = projectFinance(p)
  assert.deepEqual([account.balanceCents,account.outstandingCents,account.bankCapacityCents],[40000,30000,10000])
  const request = { version:2, purpose:'hours', minutes:120, amountCents:20000 }
  assert.throws(() => start(s,request),/exceeds.*future work/)
  assert.equal(s.payments.length,0)
  const exact = start(s,{ ...request, minutes:60, amountCents:10000 })
  assert.equal(exact.status,'processing')
  assert.equal(p.balance,60)
  applyStripe(s,network,exact.payment,intent(s.payments[0]))
  assert.equal(p.balance,120)
  assert.equal(projectFinance(p).bankCapacityCents,0)
})

test('Hour Bank offers, redemption and unused lot refunds reconcile exactly', () => {
  const s = fixture(), p = s.projects[0]
  p.offers.push({ id:'block', status:'open', amount:175, minutes:120 })
  const { payment } = submit(s, pay({ purpose:'hours', offer:'block', amountCents:17500, minutes:120 }))
  assert.equal(p.offers[0].status, 'purchased')
  assert.equal(p.balance, 120)
  assert.throws(() => submit(s, pay({ purpose:'hours', version:1, offer:'block' })), /no longer/)
  checkoutSession(p, { id:'session', minutes:60, created:new Date().toISOString() }, { used:60 })
  assert.throws(() => submit(s, refund(payment,17500), artist), /unused/)
  assert.equal(s.payments[0].refunds.length, 0)
  submit(s, refund(payment,8750), artist)
  assert.deepEqual([p.paid,p.balance,projectFinance(p).bankCents], [87.5,0,0])
})

test('partial refunds include a stable line reference, stale and excessive requests cannot refund twice', () => {
  const s = fixture(), p = s.projects[0]
  p.status = 'accepted'
  const { payment } = submit(s, pay({ purpose:'deposit' }))
  const first = refund(payment,2512)
  assert.throws(() => submit(s, first), /artist/)
  assert.equal(submit(s, first, artist).status, 'partial_refund')
  assert.equal(submit(s, first, artist).status, 'partial_refund')
  assert.equal(p.ledger.length, 2)
  assert.equal(p.status, 'accepted')
  assert.equal(projectFinance(p).depositDueCents, 2512)
  assert.equal(p.ledger[1].refundOf, p.ledger[0].id)
  assert.throws(() => submit(s, refund(payment,2512), artist), /changed/)
  assert.throws(() => submit(s, refund(payment,7489,2512), artist), /refund cents/)
  assert.equal(submit(s, refund(payment,7488,2512), artist).status, 'refunded')
  assert.equal(p.paid, 0)
})

test('exclusive reservations expire or cancel without inventory loss; failed attempts and paid claims are distinct', () => {
  const s = fixture()
  const first = submit(s, flash())
  assert.equal(first.status, 'reserved')
  assert.throws(() => submit(s, flash(), other), /reserved/)
  assert.throws(() => guardStripe(s, other, {type:'project.claim', post:'flash'}), /reserved/)
  assert.throws(() => submit(s, action('confirm',first.payment), artist), /collector/)
  s.payments[0].expires = new Date(0).toISOString()
  assert.equal(viewStripe(s, collector).stripe.payments[0].status, 'expired')
  const second = submit(s, flash(), other)
  assert.equal(submit(s, action('confirm',first.payment)).status, 'expired')
  submit(s, action('cancel', second.payment), other)
  const declined = submit(s, flash({ scenario: 'decline' }))
  assert.equal(submit(s, action('confirm',declined.payment)).status, 'failed')
  const retry = submit(s, action('retry',declined.payment))
  submit(s, action('confirm', retry.payment))
  submit(s, action('confirm', retry.payment))
  assert.equal(s.posts[0].claimCount, 1)
  assert.equal(s.projects.length, 2)
  assert.equal(s.projects[0].paid, 100)
  assert.equal(s.projects[0].ledger.length, 1)
  assert.throws(() => submit(s, flash(),other), /sold out/)
  submit(s, refund(retry.payment,10000), artist)
  assert.throws(() => submit(s, action('release',retry.payment), artist), /Cancel/)
  s.projects[0].status = 'cancelled'
  assert.throws(() => submit(s, action('release',retry.payment)), /artist/)
  submit(s, action('release',retry.payment), artist)
  submit(s, action('release',retry.payment), artist)
  assert.equal(s.posts[0].claimCount, 0)
  const full = submit(s, flash({ purpose:'flashPurchase', amountCents:40000 }), other)
  submit(s, action('confirm',full.payment), other)
  assert.equal(s.projects[0].paid, 400)
  assert.equal(s.posts[0].claimedBy, other.id)
})

test('Stripe test intent validation binds amount, metadata, currency, provider id and network; signed state is monotonic', () => {
  const s = fixture()
  start(s)
  const p = s.payments[0]
  for (const invalid of [{ amount:1 }, { amount_received:0 }, { livemode:true }, { currency:'cad' },
    { metadata:{ ...metadata(p), bp_attempt:'other' } }, { id:'not_intent' }, { metadata:{} }]) {
    applyStripe(s, network, p.id, intent(p,invalid))
    assert.equal(p.status,'processing')
    assert.equal(p.intent, undefined)
  }
  applyStripe(s, randomUUID(), p.id, intent(p))
  assert.equal(s.projects[0].ledger.length,0)
  applyStripe(s, network, p.id, intent(p))
  applyStripe(s, network, p.id, intent(p,{status:'requires_payment_method'}))
  applyStripe(s, network, p.id, intent(p))
  assert.equal(p.status,'paid')
  assert.equal(s.projects[0].ledger.length,1)
  start(s,{version:1})
  const next = s.payments[0]
  applyStripe(s,network,next.id,intent(next))
  assert.equal(next.status,'processing')
  assert.equal(s.projects[0].ledger.length,1)
})

test('timeout and manual retry reuse the provider key without a second payment; declines allow a fresh retry', async () => {
  const s = fixture()
  const result = start(s,{scenario:'decline'})
  const p = s.payments[0], keys = []
  const adapter = provider(env, async (url, req) => {
    keys.push(req.headers['Idempotency-Key'])
    if (keys.length === 1) throw Error('timeout')
    assert.equal(req.body.get('payment_method'), 'pm_card_chargeDeclined')
    return Response.json({ error:{ payment_intent:intent(p,{status:'requires_payment_method',amount_received:0}) } },{status:402})
  })
  const settle = (...args) => applyStripe(s,...args)
  await finishStripe(result,adapter,settle)
  assert.equal(result.status,'processing')
  assert.match(result.message,/not verified/)
  const again = submit(s,action('reconcile',p.id),collector,stripe)
  await finishStripe(again,adapter,settle)
  assert.equal(again.status,'failed')
  assert.equal(keys[0],keys[1])
  const retry = submit(s,action('retry',p.id),collector,stripe)
  assert.notEqual(retry.payment,p.id)
  assert.equal(retry[stripeJob].payment.decline,false)
  assert.equal(s.projects[0].ledger.length,0)
})

test('Stripe partial refund is pending until verified, matches original intent, and is never applied twice', async () => {
  const s = fixture()
  start(s)
  const p = s.payments[0]
  applyStripe(s,network,p.id,intent(p))
  const result = submit(s,refund(p.id,2900),artist,stripe)
  assert.equal(p.status,'refunding')
  assert.throws(() => submit(s,refund(p.id,2900),artist,stripe), /pending/)
  const adapter = provider(env, async (url, req) => {
    assert.equal(url,'https://api.stripe.com/v1/refunds')
    assert.equal(req.body.get('amount'),'2900')
    assert.equal(req.body.get('payment_intent'),p.intent)
    return Response.json(refundObject(p,{status:'pending'}))
  })
  await finishStripe(result,adapter,(...args) => applyStripe(s,...args))
  for (const invalid of [{ payment_intent:'pi_other' }, { id:'re_other' }, { amount: 100 }, {livemode:true}])
    applyStripe(s,network,p.id,refundObject(p,invalid))
  assert.equal(s.projects[0].paid,100)
  applyStripe(s,network,p.id,refundObject(p))
  applyStripe(s,network,p.id,refundObject(p))
  applyStripe(s,network,p.id,intent(p))
  assert.equal(p.refundedCents,2900)
  assert.equal(s.projects[0].paid,71)
  assert.equal(s.projects[0].ledger.length,2)
  submit(s,refund(p.id,7100,2900),artist,stripe)
  applyStripe(s,network,p.id,refundObject(p,{id:'re_failed',status:'failed'}))
  assert.equal(p.status,'partial_refund')
  assert.equal(s.projects[0].paid,71)
})

test('charge discrepancies require canonical expanded refund details, including external partial refunds', () => {
  const s = fixture()
  start(s)
  const p = s.payments[0]
  applyStripe(s,network,p.id,intent(p))
  const charge = { object:'charge',id:'ch_local',payment_intent:p.intent,livemode:false,currency:'usd',metadata:metadata(p),
    amount:10000, amount_refunded:5000, refunds:{data:[{ object:'refund', id:'re_external', charge:'ch_local',
      currency:'usd', status:'succeeded', amount:5000, payment_intent:p.intent }]}}
  applyStripe(s,network,p.id,charge)
  assert.ok(p.needsReview)
  assert.equal(s.projects[0].paid,100)
  for (let i=0;i<2;i++) applyStripe(s,network,p.id,intent(p,{latest_charge:charge}),true)
  assert.equal(s.projects[0].paid,50)
  assert.equal(p.refunds.length,1)
  assert.ok(!p.needsReview)
})

function signed(data, { age = 0, bad = false, live = false, type = 'payment_intent.succeeded' } = {}) {
  const raw = JSON.stringify({ id:'evt_fixture',object:'event',livemode:live,type,data:{ object:data } })
  const stamp = Math.floor(Date.now()/1000)-age
  const digest = createHmac('sha256',env.STRIPE_TEST_WEBHOOK_SECRET).update(`${stamp}.${raw}`).digest('hex')
  return new Request('https://example.invalid/api/stripe/webhook', { method:'POST',
    body:bad ? `${raw} ` : raw, headers:{ 'stripe-signature':`t=${stamp},v1=notvalid,v1=${digest}` } })
}

test('webhook requires fresh signed raw bytes and test envelope, retries storage errors, rejects oversized input', async () => {
  const s = fixture()
  start(s)
  const data = intent(s.payments[0])
  let calls = 0
  const settle = () => { calls++ }
  for (const fields of [{bad:true},{age:301},{age:-360},{live:true}])
    assert.equal((await webhook(signed(data,fields),env,settle)).status,400)
  assert.equal((await webhook(signed({...data,livemode:true}),env,settle)).status,400)
  assert.equal((await webhook(signed(data),{},settle)).status,400)
  assert.equal((await webhook(signed({...data,large:'x'.repeat(1048576)}),env,settle)).status,413)
  assert.equal((await webhook(signed(data,{type:'other.event'}),env,settle)).status,204)
  assert.equal(calls,0)
  assert.equal((await webhook(signed(data),env,settle)).status,204)
  assert.equal(calls,1)
  assert.equal((await webhook(signed(data),env,() => {throw Error('storage')})).status,503)
})

test('structured transactions: one exclusive reservation, racing response and webhook post one ledger entry and one notice per participant', async () => {
  const db = new PGlite()
  const run = (fn) => db.transaction((tx) => fn((q,args) => tx.query(q,args).then((r) => r.rows)))
  const read = () => run((sql) => loadNetwork(sql,network))
  const write = (me,a) => run(async (sql) => {
    const s = await loadNetwork(sql,network,{actor:me.id,action:a})
    const result = submit(s,a,me,stripe)
    await saveNetwork(sql,network,s)
    return result
  })
  try {
    await db.transaction((tx) => migrate(tx))
    await run((sql) => createNetworkState(sql,network,fixture()))
    const results = await Promise.allSettled([collector,other].map((me) => write(me,flash({mode:'stripe'}))))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length,1)
    const reserved = (await read()).payments[0]
    const buyer = reserved.actor === collector.id ? collector : other
    const result = await write(buyer,action('confirm',reserved.id))
    const p = result[stripeJob].payment
    const settle = (n,id,data,api) => settleStripe(n,id,data,api,run)
    const callback = () => webhook(signed(intent(p)),env,settle)
    const replay = await Promise.all([callback(),callback(),finishStripe(result,{process:async () => intent(p)},settle)])
    assert.deepEqual(replay.slice(0,2).map((res) => res.status),[204,204])
    const saved = await read()
    assert.equal(saved.posts[0].claimedBy,buyer.id)
    assert.equal(saved.posts[0].claimCount,1)
    assert.equal(saved.projects[0].ledger.length,1)
    assert.equal(saved.payments[0].entry,saved.projects[0].ledger[0].id)
    const notices = () => run((sql) => sql(`select actor from notification_events where kind='payment' and status='inbox'`))
    assert.deepEqual((await notices()).map((r) => r.actor).sort(),[buyer.id,artist.id].sort())
    const submitted = await write(artist,refund(p.id,600))
    const r = refundObject(submitted[stripeJob].payment)
    const refundHook = () => webhook(signed(r,{type:'refund.updated'}),env,settle)
    await Promise.all([refundHook(),refundHook(),callback()])
    const after = await read()
    assert.equal(after.projects[0].paid,94)
    assert.equal(after.projects[0].ledger.length,2)
    assert.equal((await notices()).length,4)
    const stale = pay({ project:after.projects[0].id, version:2, mode:'stripe' })
    const attempts = await Promise.allSettled([write(buyer,stale),write(buyer,{...stale,requestId:randomUUID()})])
    assert.equal(attempts.filter((r) => r.status === 'fulfilled').length,1)
    assert.equal((await read()).payments.filter((item) => item.status === 'processing').length,1)
  } finally {
    await db.close()
  }
})
