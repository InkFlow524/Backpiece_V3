import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actFinance, checkoutSession, filterFinance, financeAnalytics, financePeriod, financeReport,
  finishProject, formatCents, migrateFinance, postTransaction, previewSession, projectFinance,
  publicLedger, toCents, viewFinance,
} from '../lib/finance.mjs'
import { actCommercial, viewCommercial } from '../lib/finance/invoices.mjs'
import { today } from '../lib/finance/expenses.mjs'
import { actProjects, seedProjects } from '../lib/projects.mjs'
import { seedSocial } from '../lib/seed.mjs'

const artist = { id: 'a', role: 'artist' }
const client = { id: 'c', role: 'collector' }
const studio = { id: 'st', role: 'studio' }
const date = (day) => `2026-01-${String(day).padStart(2, '0')}T18:00:00.000Z`

function fixture(fields = {}) {
  const p = {
    id: 'work', artist: artist.id, collector: client.id, title: 'Sparrow', created: date(1),
    price: 1000, deposit: 200, rate: 200, status: 'active', balance: 0, paid: 0,
    appointments: [], sessions: [], ledger: [], ...fields,
  }
  const s = { users: [artist, client, studio], projects: [p], studios: [{ id: studio.id, members: [{ artist: artist.id }] }] }
  const post = (kind, amountCents, options = {}) =>
    postTransaction(p, { kind, amountCents, author: artist.id, note: 'Test record', ...options })
  const session = (minutes, options = {}, info = {}) =>
    checkoutSession(p, { id: `s${p.sessions.length}`, minutes, ...info }, options)
  const manual = (kind, amountCents, options = {}, me = artist) =>
    actFinance(s, me, {
      type: 'finance.record', id: p.id, kind, amountCents, note: 'Manual record',
      requestId: `manual:${p.ledger.length}`, ...options,
    })
  const unchanged = (fn, reason) => {
    const before = structuredClone(s)
    assert.throws(fn, reason)
    assert.deepEqual(s, before)
  }
  return { s, p, post, session, manual, unchanged }
}

test('Ryan’s $1,000 service: cash, held funds, recognition, commission, supplies and take-home', () => {
  const { p, s, post, session } = fixture({ studio: studio.id })
  actCommercial(s, artist, {
    type: 'commercial.agreement', studio: studio.id, model: 'percentage', basisPoints: 3000, tips: false,
  })
  function snapshot(cash, held, minutes, value, earned, balance, outstanding) {
    const t = financeReport(s, artist).totals
    assert.deepEqual(
      [t.cashCents, t.depositCents, t.bankMinutes, t.bankCents, t.earnedCents, t.balanceCents, t.outstandingCents],
      [cash, held, minutes, value, earned, balance, outstanding],
    )
    assert.equal(t.obligationCents, held + value)
    assert.equal(t.futureCents, 100000 - earned)
    assert.equal(t.paidCents, p.paid * 100)
  }
  snapshot(0, 0, 0, 0, 0, 100000, 0)
  post('deposit', 20000, { method: 'card' })
  snapshot(20000, 20000, 0, 0, 0, 80000, 0)
  post('purchase', 45000, { minutes: 180, offer: 'discount', method: 'transfer' })
  snapshot(65000, 20000, 180, 45000, 0, 35000, 0)
  const work = session(180, { used: 180 })
  assert.equal(work.checkout.bankCents, 45000)
  snapshot(65000, 20000, 0, 0, 45000, 35000, 0)
  const complete = finishProject(p)
  p.status = 'completed'
  assert.equal(finishProject(p).id, complete.id)
  snapshot(65000, 0, 0, 0, 100000, 35000, 35000)
  post('payment', 35000, { method: 'cash' })
  snapshot(100000, 0, 0, 0, 100000, 0, 0)
  post('tip', 10000, { method: 'other' })
  snapshot(110000, 0, 0, 0, 100000, 0, 0)
  actCommercial(s, artist, {
    type: 'commercial.expense', date: today(), category: 'Ink', vendor: 'Test supplier', amountCents: 7500,
  })
  const data = viewFinance(s, artist).finance
  const { commercial } = viewCommercial(s, artist)
  const { current } = financeAnalytics(data, commercial, { period: 'year' })
  const t = current.totals
  assert.equal(t.grossSalesCents, 100000)
  assert.equal(t.tipCents, 10000)
  assert.equal(t.commissionCents, 30000)
  assert.equal(t.expenseCents, 7500)
  assert.equal(t.operatingProfitCents, 62500)
  assert.equal(t.takeHomeCents, 72500)
  assert.equal(t.sessions, 1)
  assert.equal(t.billableMinutes, 180)
  assert.equal(t.averageSessionCents, 100000)
  assert.equal(t.effectiveHourlyCents, 33333)
  assert.equal(current.sessions.reduce((n, r) => n + r.earnedCents, 0), 100000)
  assert.ok(current.shares.every((share) => current.sessions.some((r) => r.id === share.transaction)))
  assert.equal(viewCommercial(s, studio).commercial.shares.length, 0)
})

test('one checkout can earn all work, apply deposit, redeem time, take a payment and tip exactly once', () => {
  const { s, p, post, session, unchanged } = fixture()
  post('deposit', 20000)
  post('purchase', 45000, { minutes: 180 })
  const fields = {
    finish: true, used: 180, paymentCents: 35000, tipCents: 10000, method: 'card', requestId: 'checkout',
  }
  const invoice = previewSession(p, { ...fields, minutes: 180 })
  assert.equal(invoice.depositAppliedCents, 20000)
  assert.equal(invoice.dueCents, 0)
  const first = session(180, fields, { appointment: 'appointment' })
  assert.deepEqual(session(180, fields, { appointment: 'appointment' }), first)
  unchanged(() => session(180, { ...fields, tipCents: 3 }, { appointment: 'appointment' }), /different/)
  assert.equal(p.sessions.length, 1)
  assert.equal(p.ledger.length, 3)
  assert.equal(p.ledger.at(-1).appointment, 'appointment')
  assert.equal(p.ledger.at(-1).amountCents, 45000)
  assert.equal(p.ledger.at(-1).amount, 350)
  assert.equal(finishProject(p).earnedCents, 0)
  assert.equal(financeReport(s, artist).totals.cashCents, 110000)
})

test('final checkout accepts prior unpaid work without earning it twice or selling it again as prepaid time', () => {
  const { p, post, session, unchanged } = fixture()
  session(60)
  assert.equal(projectFinance(p).bankCapacityCents, 80000)
  unchanged(() => post('purchase', 80001, { minutes: 120 }), /unearned/)
  post('purchase', 30000, { minutes: 120 })
  const saved = session(180, { used: 120, finish: true, paymentCents: 70000 })
  assert.equal(saved.checkout.priorDueCents, 20000)
  assert.equal(saved.checkout.chargeCents, 80000)
  assert.equal(saved.checkout.dueCents, 0)
  finishProject(p)
  p.status = 'completed'
  assert.equal(projectFinance(p).earnedCents, 100000)
  assert.equal(projectFinance(p).cashCents, 100000)
  assert.equal(projectFinance(p).outstandingCents, 0)
  unchanged(() => post('correction', 0, { reverses: saved.checkout.transaction }), /closed/)
})

test('decimal flash quote, deposit, discounted offer, appointment collection and final session all reconcile', () => {
  const s = seedSocial({ portrait: [], work: [], studio: [], flash: [] })
  seedProjects(s)
  const owner = s.users.find((u) => u.id === 'artist')
  const customer = s.users.find((u) => u.id === 'collector')
  const flash = s.posts.find((r) => r.id === 'flash1')
  Object.assign(flash, { price: 400.03, deposit: 55.51 })
  const { id } = actProjects(s, customer, {
    type: 'project.claim', post: flash.id, price: 400.03, amount: 55.51, checkout: 'test',
  })
  const p = s.projects.find((row) => row.id === id)
  actProjects(s, owner, { type: 'project.offer', id, amount: 99.99, minutes: 75 })
  actProjects(s, customer, { type: 'project.purchase', id, offer: p.offers[0].id, amount: 99.99, checkout: 'test' })
  p.appointments.push({ id: 'sitting', status: 'scheduled', minutes: 90, start: date(3) })
  actProjects(s, owner, {
    type: 'project.collect', id, appointment: 'sitting', paymentCents: 12444, method: 'transfer', requestId: 'collect',
  })
  const action = {
    type: 'project.session', id, appointment: 'sitting', used: 75, minutes: 90,
    finish: true, paymentCents: 12009, tipCents: 2345, method: 'card', requestId: 'finish',
  }
  actProjects(s, owner, action)
  assert.throws(() => actProjects(s, owner, action), /already|active/)
  const report = financeReport(s, owner, { project: id, client: customer.id })
  assert.equal(report.totals.balanceCents, 0)
  assert.equal(report.totals.obligationCents, 0)
  assert.equal(report.totals.earnedCents, 40003)
  assert.equal(report.totals.cashCents, 42348)
  assert.equal(report.totals.tipCents, 2345)
  assert.equal(report.totals.billableMinutes, 90)
  assert.equal(report.transactions.filter((r) => r.appointment === 'sitting').length, 3)
  assert.equal(report.transactions[1].offer, p.offers[0].id)
  assert.equal(p.status, 'completed')
})

test('discounted, fractional FIFO redemptions reconcile every cent at purchase rate after a rate change', () => {
  const { s, p, post, session, unchanged } = fixture()
  const cheap = post('purchase', 10001, { minutes: 60 })
  const second = post('purchase', 20002, { minutes: 60 })
  assert.equal(cheap.rateCents, 10001)
  p.rate = 999
  session(1, { used: 1 })
  assert.equal(projectFinance(p).earnedCents, 167)
  unchanged(() => post('correction', 0, { reverses: cheap.id }), /Hour Bank/)
  session(60, { used: 60 })
  assert.deepEqual(p.ledger.at(-1).lotChanges, [
    { lot: cheap.id, minutes: -59, amountCents: -9834 },
    { lot: second.id, minutes: -1, amountCents: -333 },
  ])
  for (let i = 0; i < 59; i++) session(1, { used: 1 })
  const r = financeReport(s, artist)
  assert.equal(r.totals.bankCents, 0)
  assert.equal(r.totals.earnedCents, 30003)
  assert.equal(r.totals.cashCents, 30003)
  assert.equal(r.totals.bankAppliedCents, 30003)
  assert.deepEqual(r.lots.map((l) => [l.rateCents, l.remainingMinutes, l.remainingCents]), [[10001, 0, 0], [20002, 0, 0]])
})

test('historical partial service, cancellations and refunds retain original IDs and unused amounts', () => {
  const { s, p, post, session, unchanged } = fixture()
  const deposit = post('deposit', 20000, { created: date(2) })
  const purchase = post('purchase', 45000, { created: date(3), minutes: 180 })
  session(60, { used: 60 }, { created: date(4) })
  unchanged(() => post('refund', 45000, { refundOf: purchase.id }), /unused/)
  const refund = post('refund', 30000, { refundOf: purchase.id, created: date(5) })
  assert.equal(refund.minutes, -120)
  assert.equal(refund.refundOf, purchase.id)
  assert.equal(purchase.minutes, 180)
  p.status = 'cancelled'
  p.timeline = [{ title: 'Project cancelled', created: date(6) }]
  post('refund', 10000, { refundOf: deposit.id, created: date(7) })
  post('refund', 10000, { refundOf: deposit.id, created: date(8) })
  unchanged(() => post('refund', 1, { refundOf: deposit.id }), /exceeds/)
  const report = financeReport(s, artist)
  assert.equal(report.totals.refundCents, 50000)
  assert.equal(report.totals.earnedCents, 15000)
  assert.equal(report.totals.cashCents, 15000)
  assert.equal(report.totals.obligationCents, 0)
  assert.equal(report.totals.balanceCents, 0)
  const partial = filterFinance(report, { from: date(4), to: date(5) })
  assert.equal(partial.transactions.length, 1)
  assert.equal(partial.totals.cashCents, 0)
  assert.equal(partial.totals.earnedCents, 15000)
  assert.equal(partial.totals.balanceCents, 35000)
  assert.equal(partial.totals.bankMinutes, 120)
  assert.equal(partial.totals.obligationCents, 50000)
  assert.equal(partial.lots[0].remainingCents, 30000)
})

test('counterentries restore exact original lots and reverse session cash, tips, hours and service', () => {
  const { p, post, session, unchanged } = fixture()
  post('purchase', 10001, { minutes: 60 })
  post('purchase', 20002, { minutes: 60 })
  session(90, { chargeCents: 30000, used: 80, paymentCents: 10000, tipCents: 255 })
  const original = structuredClone(p.ledger.at(-1))
  session(10, { used: 10 })
  const reverse = post('correction', 0, { reverses: original.id })
  assert.deepEqual(p.ledger[2], original)
  assert.equal(reverse.earnedCents, -30000)
  assert.equal(reverse.cashCents, -10255)
  assert.equal(reverse.tipCents, -255)
  assert.equal(reverse.sessions, -1)
  assert.equal(reverse.billableMinutes, -90)
  assert.equal(projectFinance(p).bankMinutes, 110)
  unchanged(() => post('correction', 0, { reverses: original.id }), /already/)
  unchanged(() => post('correction', 0, { reverses: reverse.id }), /cannot/)
  session(110, { used: 110 })
  assert.equal(projectFinance(p).earnedCents, 30003)
  assert.equal(projectFinance(p).obligationCents, 0)
})

test('time-only adjustments preserve held cash and support signed corrections', () => {
  const { p, post, unchanged } = fixture()
  post('purchase', 12345, { minutes: 120 })
  unchanged(() => post('adjustment', 0, { minutes: -121 }), /Hour Bank/)
  const minus = post('adjustment', 0, { minutes: -60 })
  assert.equal(projectFinance(p).paymentHeldCents, 6173)
  assert.equal(projectFinance(p).obligationCents, 12345)
  post('correction', 0, { reverses: minus.id })
  const plus = post('adjustment', 0, { minutes: 12 })
  assert.equal(p.balance, 132)
  assert.equal(projectFinance(p).bankCents, 12345)
  post('correction', 0, { reverses: plus.id })
  assert.equal(p.balance, 120)
  assert.equal(projectFinance(p).earnedCents, 0)
})

test('a corrected refund restores the original refundable amount and never erases delivered work', () => {
  const { p, post, session, unchanged } = fixture()
  const source = session(60, { paymentCents: 20000, tipCents: 1000 }).checkout.transaction
  const refund = post('refund', 1300, { refundOf: source })
  assert.equal(projectFinance(p).outstandingCents, 1300)
  post('correction', 0, { reverses: refund.id })
  assert.equal(projectFinance(p).outstandingCents, 0)
  post('refund', 21000, { refundOf: source })
  unchanged(() => post('refund', 1, { refundOf: source }), /exceeds/)
  const t = projectFinance(p)
  assert.equal(t.tipCents, 0)
  assert.equal(t.cashCents, 0)
  assert.equal(t.earnedCents, 20000)
  assert.equal(t.refundCents, 21000)
  assert.equal(t.outstandingCents, 20000)
})

test('processor references cannot be forged by manual callers or exposed in projections', () => {
  const { s, p, post, manual, unchanged } = fixture()
  const payment = post('payment', 101, {
    author: client.id, method: 'test', reference: 'bp:private', idempotencyKey: 'bp:pay:private',
  })
  const inputs = { entry: payment.id, reference: 'bp:pretend', trusted: true, refundOf: payment.id }
  unchanged(() => manual('refund', 101, inputs), /processor/)
  unchanged(() => manual('payment', 0, { ...inputs, type: 'finance.correct' }), /processor/)
  unchanged(() => post('correction', 0, { reverses: payment.id }), /processor/)
  unchanged(() => manual('payment', 10, { method: 'stripe' }), /manual/)
  const refund = { reference: 'bp:refund', refundOf: payment.id, method: 'test', idempotencyKey: 'bp:refund:test' }
  const first = post('refund', 101, refund)
  assert.equal(post('refund', 101, refund).id, first.id)
  assert.equal(p.paid, 0)
  assert.equal(publicLedger(p)[0].managed, true)
  for (const me of [artist, client]) {
    const view = viewFinance(s, me)
    assert.ok(!JSON.stringify(view).includes('bp:'))
    assert.equal(view.finance.transactions.length, 2)
  }
  assert.deepEqual(viewFinance(s, studio), {})
  assert.deepEqual(financeReport(s, { ...artist, id: 'other' }).transactions, [])
})

test('manual inputs are authorized, integer cents, method validated and keyed per logical action', () => {
  const { s, p, manual, unchanged } = fixture({ status: 'accepted', kind: 'flash', deposit: 12.34, price: 100.05 })
  p.appointments.push({ id: 'a1', status: 'scheduled', minutes: 60, start: date(2) })
  for (const me of [studio, client, { ...artist, id: 'other' }])
    unchanged(() => manual('deposit', 25, {}, me), /artist/)
  for (const bad of [0, -1, 0.1, '100', NaN, Infinity, 1235])
    unchanged(() => manual('deposit', bad), /amount|exceeds/i)
  unchanged(() => manual('deposit', 25, { requestId: '' }), /request ID/)
  unchanged(() => manual('deposit', 25, { appointment: 'other' }), /appointment/)
  const options = { appointment: 'a1', method: 'transfer', requestId: 'deposit' }
  const deposit = manual('deposit', 1234, options)
  assert.equal(p.status, 'active')
  assert.deepEqual(manual('deposit', 1234, options), deposit)
  unchanged(() => manual('deposit', 123, options), /different/)
  assert.equal(p.ledger[0].appointment, 'a1')
  manual('payment', 1001, { method: 'card', feeCents: 31, reference: 'bp:forged', author: client.id })
  assert.equal(p.ledger.at(-1).author, artist.id)
  assert.equal(p.ledger.at(-1).managed, false)
  manual('payment', 999, { method: 'cash' })
  const tip = manual('tip', 123, { method: 'other' })
  assert.equal(projectFinance(p).balanceCents, 6771)
  assert.equal(financeReport(s, artist).totals.feeCents, 31)
  assert.equal(financeReport(s, client).totals.feeCents, 0)
  manual('payment', 0, { type: 'finance.correct', entry: tip.entry })
  assert.equal(projectFinance(p).tipCents, 0)
  assert.equal(projectFinance(p).cashCents, 3234)
  assert.equal(projectFinance(p).earnedCents, 0)
})

test('invalid checkout is atomic; previous payments and deposit apply without another receipt', () => {
  const { p, post, session, unchanged } = fixture()
  post('deposit', 10000)
  post('payment', 9000)
  for (const bad of [
    { depositAppliedCents: 10001 }, { paymentCents: 1001 }, { tipCents: -1 }, { used: 1 },
    { chargeCents: 100001 }, { used: 1.5 }, { method: 'stripe' },
  ]) unchanged(() => session(60, bad), /deposit|payment|cents|bank|charge/i)
  const saved = session(60, { paymentCents: 1000, tipCents: 10 })
  assert.equal(saved.checkout.paymentAppliedCents, 9000)
  assert.equal(saved.checkout.dueCents, 0)
  assert.equal(projectFinance(p).cashCents, 20010)
  assert.equal(projectFinance(p).obligationCents, 0)
})

test('legacy migration retains original IDs, timestamps and totals without repeatedly synthesizing sessions', () => {
  const s = seedSocial({ portrait: [], work: [], studio: [], flash: [] })
  seedProjects(s)
  const before = structuredClone(s)
  const projected = financeReport(s, { role: 'artist', id: 'artist' })
  assert.deepEqual(s, before)
  migrateFinance(s)
  const once = structuredClone(s)
  migrateFinance(s)
  assert.deepEqual(s, once)
  for (const [i, p] of s.projects.entries()) {
    const old = before.projects[i]
    assert.equal(p.paid, old.paid)
    assert.equal(p.balance, old.balance)
    for (const line of old.ledger) {
      const current = p.ledger.find((item) => item.id === line.id)
      for (const key of Object.keys(line)) assert.equal(current[key], line[key])
    }
    assert.deepEqual(p.sessions, old.sessions)
  }
  const sleeve = projected.projects.find((p) => p.id === 'sleeve')
  assert.equal(sleeve.bankMinutes, 180)
  assert.equal(sleeve.bankCents, sleeve.rateCents * 3)
  assert.equal(sleeve.earnedCents, sleeve.rateCents * 5)
  assert.equal(sleeve.depositCents, 15000)
  assert.equal(projected.totals.sessions, 3)
  const done = projected.projects.find((p) => p.id === 'keepsake')
  assert.equal(done.earnedCents, done.priceCents)
  assert.equal(done.outstandingCents, 0)
})

test('periods use calendar boundaries, DST, previous period and local Monday; bookings cap at future work', () => {
  const { s, p, post } = fixture({ price: 300.25 })
  p.appointments = ['scheduled', 'scheduled', 'pending', 'cancelled'].map((status, i) => ({
    id: `b${i}`, status, minutes: 60, start: date(i + 3),
  }))
  post('payment', 1234, { created: date(2) })
  const data = financeReport(s, artist)
  const r = financeAnalytics(data, {}, { now: date(2), period: 'custom', from: date(3), to: date(5) })
  assert.equal(r.current.totals.scheduledCents, 30025)
  assert.equal(r.current.totals.upcomingMinutes, 120)
  assert.equal(r.current.totals.bookedMinutes, 120)
  assert.equal(r.current.bookings.length, 2)
  assert.equal(r.previous.totals.paymentCents, 1234)
  assert.equal(r.current.totals.paymentCents, 0)
  assert.equal(r.current.totals.paymentHeldCents, 1234)
  for (const [period, start, end] of [
    ['day', '2026-03-08', '2026-03-09'], ['week', '2026-03-02', '2026-03-09'],
    ['month', '2026-03-01', '2026-04-01'], ['quarter', '2026-01-01', '2026-04-01'],
    ['year', '2026-01-01', '2027-01-01'],
  ]) {
    const range = financePeriod(period, { now: '2026-03-08T16:00:00Z', timeZone: 'America/Denver' })
    assert.equal(range.from, `${start}T07:00:00.000Z`)
    assert.equal(range.to, `${end}T0${period === 'year' ? 7 : 6}:00:00.000Z`)
    assert.equal(range.previous.to, range.from)
  }
})

test('money conversion never accepts sub-cent or partially parsed numbers', () => {
  assert.equal(toCents('123.45'), 12345)
  assert.equal(toCents('.05'), 5)
  assert.equal(toCents(0.29), 29)
  assert.equal(formatCents(-29), '-$0.29')
  for (const invalid of ['', '.', '.001', '15x', 1.001, '1e1', true, Infinity, null, '999999999999999'])
    assert.throws(() => toCents(invalid))
})
