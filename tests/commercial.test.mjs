import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { checkImage } from '../lib/common.mjs'
import { canPublishMedia } from '../lib/privacy.mjs'
import { actProjects } from '../lib/projects.mjs'
import { financeReport, postTransaction } from '../lib/finance.mjs'
import {
  actCommercial, billingMap, documentDraft, documentSnapshot, enrichDocument, projectBilling, viewCommercial,
} from '../lib/finance/invoices.mjs'
import { commercialReport } from '../lib/finance/studio.mjs'
import { occurrence, startOfDay, today } from '../lib/finance/expenses.mjs'
import { documentPDF, sections, studioReceipt } from '../app/finance/commercial/pdf.mjs'

const artist = { id: 'artist', role: 'artist', name: 'Lin', location: 'Denver' }
const collector = { id: 'private-client', role: 'collector', name: 'Jess' }
const other = { id: 'other', role: 'artist', name: 'Erin' }
const studio = { id: 'studio', role: 'studio', name: 'Studio' }
const receipt = '/api/media/private-receipt'

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-31T17:00:00Z') })
  const p = {
    id: 'private-project', artist: artist.id, collector: collector.id, title: 'Botanical sleeve',
    price: 1000, deposit: 200, rate: 150, created: '2026-01-01T16:00:00Z', status: 'active',
    ledger: [], sessions: [], timeline: [], appointments: [], balance: 0, paid: 0,
  }
  const s = {
    users: [artist, collector, studio, other], projects: [p], notifications: [],
    studios: [{ id: studio.id, members: [{ artist: artist.id, scheduling: false }] }],
    uploads: [{ owner: artist.id, purpose: 'receipt', src: receipt }, { owner: artist.id, src: '/api/media/public' }],
  }
  const act = (type, data, me = artist) => actCommercial(s, me, { type: `commercial.${type}`, ...data })
  const view = (me = artist) => viewCommercial(s, me).commercial
  const report = (me, filters) => commercialReport(view(me), filters)
  const terms = options => act('agreement', {
    model: 'percentage', studio: studio.id, basisPoints: 3000, date: today(), ...options,
  }).id
  const post = (kind, amountCents, data) => postTransaction(p, {
    kind, amountCents, note: 'private-ledger-note', author: artist.id, method: 'cash', ...data,
  })
  const funds = () => {
    post('deposit', 20000)
    post('purchase', 45000, { minutes: 180 })
  }
  const checkout = (options = {}) => actProjects(s, artist, {
    type: 'project.session', id: p.id, requestId: 'checkout-test', minutes: 240, used: 180,
    chargeCents: 100000, depositAppliedCents: 20000, paymentCents: 35000,
    tipCents: 10000, method: 'cash', receipt: true, ...options,
  })
  return { p, s, act, view, report, terms, post, funds, checkout }
}

test('one project reconciles from artist checkout to receipt, take-home and studio settlement', async t => {
  const { s, act, view, report, terms, funds, checkout, p } = fixture(t)
  const agreement = terms()
  funds()
  assert.equal(report().commissionCents, 0)
  const result = checkout()
  act('expense', { date: today(), vendor: 'Private supply house', category: 'Ink', amountCents: 7500, receipt, project: p.id })
  const totals = () => financeReport(s, artist, {}, report()).totals
  assert.equal(totals().cashCents, 110000)
  assert.equal(totals().earnedCents, 100000)
  assert.equal(totals().bankCents, 0)
  assert.equal(totals().depositCents, 0)
  assert.equal(totals().commissionCents, 30000)
  assert.equal(totals().takeHomeCents, 72500)
  const [doc] = view(collector).documents
  assert.equal(doc.id, result.receipt)
  assert.equal(doc.usedMinutes, 180)
  assert.equal(doc.bankAppliedCents, 45000)
  assert.equal(doc.depositAppliedCents, 20000)
  assert.equal(doc.tipCents, 10000)
  assert.equal(doc.dueCents, 0)
  assert.equal(doc.paidCents, 110000)
  assert.deepEqual(doc.payments.map(p => p.cashCents), [20000, 45000, 45000])
  assert.doesNotMatch(JSON.stringify(doc), /private-ledger-note|Private supply house|private-receipt/)
  assert.equal(view(other).documents.length, 0)
  assert.deepEqual(view(studio).agreements, [])
  assert.equal(report(studio).studioCents, 0)
  act('grant', { agreement, enabled: true })
  assert.equal(report(studio).studioCents, 30000)
  assert.doesNotMatch(JSON.stringify(view(studio)), /private-|Private supply house|Botanical|Jess|Lin/)
  assert.equal(report(artist, { project: p.id }).expenseCents, 7500)
  assert.equal(report(artist, { project: 'wrong' }).commissionCents, 0)
  const transfer = { agreement, expectedCents: 30000, amountCents: 25000, method: 'transfer' }
  assert.throws(() => act('settle', transfer, studio))
  assert.throws(() => act('settle', { ...transfer, amountCents: 30001 }))
  act('settle', transfer)
  assert.throws(() => act('settle', transfer), /changed/)
  assert.equal(report(studio).settledCents, 25000)
  assert.equal(report(studio).dueCents, 5000)
  act('settle', { ...transfer, expectedCents: 5000, amountCents: 5000 })
  assert.equal(report(studio).dueCents, 0)
  const payment = studioReceipt(report(studio).settlements[0], 1)
  assert.equal(sections(payment)[0][1].at(-1)[1], 5000)
  assert.doesNotMatch(JSON.stringify(payment), /private-|Botanical|Jess/)
  assert.equal((await PDFDocument.load(await documentPDF(payment))).getPageCount(), 1)
  assert.equal(totals().takeHomeCents, 72500)
  act('grant', { agreement, enabled: false })
  assert.equal(view(studio).settlements.length, 0)
  assert.equal(report().settledCents, 30000)
})

test('calendar rights grant nothing; roster departure and rejoining do not restore a finance grant', t => {
  const { s, act, terms, view } = fixture(t)
  s.studios[0].members[0].scheduling = true
  const agreement = terms()
  assert.deepEqual(view(studio).agreements, [])
  for (const me of [studio, collector, other]) assert.throws(() => act('grant', { agreement, enabled: true }, me))
  act('grant', { agreement, enabled: true })
  assert.equal(view(studio).agreements.length, 1)
  s.studios[0].members = []
  assert.throws(() => act('grant', { agreement, enabled: true }))
  s.studios[0].members.push({ artist: artist.id, scheduling: true })
  assert.deepEqual(view(studio).agreements, [])
})

test('historical splits survive version changes, corrections and partial refunds', t => {
  const { p, act, funds, checkout, terms, report, post, view } = fixture(t)
  const first = terms({ tips: true })
  act('grant', { agreement: first, enabled: true })
  funds()
  checkout()
  const session = p.ledger.at(-1)
  assert.equal(report().commissionCents, 33000)
  // Replacing terms in the same clock tick must not reprice the just-saved work.
  const next = terms({ model: 'independent', previous: first })
  assert.equal(view().agreements.length, 2)
  assert.deepEqual(view(studio).agreements.map(a => a.id), [first])
  assert.throws(() => terms({ previous: first }), /changed/)
  assert.equal(report().commissionCents, 33000)
  const refund = post('refund', 5000, { refundOf: session.id })
  assert.equal(report().commissionCents, 31500)
  assert.equal(report(studio).commissionCents, 31500)
  assert.equal(report(artist, { agreement: next }).commissionCents, 0)
  post('correction', 0, { reverses: refund.id })
  assert.equal(report().commissionCents, 33000)
})

test('a reversal of settled work creates a credit; a studio cannot claim another studio’s project', t => {
  const { p, act, funds, checkout, terms, report, post } = fixture(t)
  const agreement = terms()
  funds()
  checkout()
  act('settle', { agreement, expectedCents: 30000, amountCents: 30000, method: 'cash' })
  post('correction', 0, { reverses: p.ledger.at(-1).id })
  assert.equal(report().dueCents, -30000)
  act('settle', { agreement, expectedCents: -30000, amountCents: 30000, method: 'cash' })
  assert.equal(report().dueCents, 0)
  p.studio = 'elsewhere'
  checkout({ requestId: 'new-checkout' })
  assert.equal(report().commissionCents, 0)
})

test('invalid split, grant, model, membership and rent fail before saving terms', t => {
  const { terms, view } = fixture(t)
  for (const fields of [{ basisPoints: 0 }, { basisPoints: 10001 }, { basisPoints: 1.1 },
    { tips: 'true' }, { model: 'invalid' }, { studio: 'wrong' },
    { model: 'hybrid', cadence: 'monthly', rentCents: -1 }]) {
    assert.throws(() => terms(fields))
  }
  assert.equal(view().agreements.length, 0)
})

test('commission options exclude deposits, redeemed hours and refunds, with no double-count on completion', t => {
  const { p, terms, funds, checkout, report, post } = fixture(t)
  terms({ deposits: false, prepaid: false, refunds: false })
  funds()
  checkout({ finish: true })
  const session = p.ledger.find(e => e.kind === 'session')
  post('refund', 2000, { refundOf: session.id })
  assert.equal(report().commissionCents, 10500)
})

test('rent follows its original anchor across short months, amendments and inclusive period starts', t => {
  const { terms, report } = fixture(t)
  const first = terms({ date: '2026-01-31', model: 'booth', rentCents: 90000, cadence: 'monthly' })
  assert.equal(report().rentCents, 270000)
  assert.equal(report(artist, { from: startOfDay('2026-02-28'), to: startOfDay('2026-03-31') }).rentCents, 90000)
  terms({ previous: first, model: 'hybrid', rentCents: 80000, cadence: 'monthly' })
  assert.equal(report().rentCents, 270000)
  t.mock.timers.tick(31 * 86400000)
  assert.equal(report().rentCents, 350000)
})

test('expense categories and attachments stay private; repeats stop without deleting history', t => {
  const { view, act, report, s } = fixture(t)
  act('category', { name: 'Aftercare supplies' })
  assert.throws(() => act('category', { name: 'aftercare SUPPLIES' }))
  const fields = { vendor: 'Private vendor', category: 'Aftercare supplies', date: '2026-01-31',
    amountCents: 1001, cadence: 'monthly', receipt }
  for (const invalid of [{ amountCents: 0 }, { amountCents: 10.2 }, { date: '2026-02-30' },
    { date: '2026-04-01' }, { category: 'unknown' }, { receipt: '/api/media/public' }, { project: 'wrong' }]) {
    assert.throws(() => act('expense', { ...fields, ...invalid }))
  }
  assert.throws(() => act('expense', fields, collector))
  assert.throws(() => act('expense', { ...fields, category: 'Ink' }, other), /receipt/)
  assert.throws(() => checkImage(s, artist, receipt))
  assert.equal(canPublishMedia(s, artist.id, receipt), false)
  const { id } = act('expense', fields)
  assert.equal(report().expenseCents, 3003)
  assert.deepEqual(view().expenses.map(e => e.date), ['2026-03-31', '2026-02-28', '2026-01-31'])
  assert.equal(view().expenses.filter(e => e.receipt).length, 1)
  assert.equal(view(other).categories.includes(fields.category), false)
  assert.equal(view(studio).expenses.length, 0)
  assert.equal(view(collector).expenses, undefined)
  assert.throws(() => act('stop', { id }, other))
  act('stop', { id })
  t.mock.timers.tick(90 * 86400000)
  assert.equal(report().expenseCents, 3003)
  assert.equal(occurrence('2024-02-29', 'yearly', 4), '2028-02-29')
})

test('invoices are immutable, participant-only and balanced; drafts and issued PDFs parse', async t => {
  const { s, p, view, act, funds, checkout } = fixture(t)
  const data = { id: p.id, kind: 'invoice', issuer: 'Kōi Studio', discountCents: 10000, taxCents: 5000,
    items: [{ label: 'Design', amountCents: 5000 }, { label: 'Tattoo', amountCents: 100000 }] }
  const preview = input => documentDraft(financeReport(s, artist), s.users, input)
  assert.throws(() => preview({ ...data, items: [{}] }))
  assert.throws(() => preview({ ...data, taxCents: 10 }), /quote/)
  assert.throws(() => preview({ ...data, kind: 'receipt' }), /recorded payment/)
  const old = preview(data)
  funds()
  assert.throws(() => act('document', { ...data, ledgerVersion: old.ledgerVersion, totalCents: old.totalCents }), /changed/)
  const draft = preview(data)
  const fields = { ...data, ledgerVersion: draft.ledgerVersion, totalCents: draft.totalCents, paidCents: 99999 }
  for (const me of [other, collector, studio]) assert.throws(() => act('document', fields, me))
  act('document', fields)
  checkout()
  const [invoice, receipt] = view(collector).documents
  assert.equal(invoice.paidCents, 65000)
  assert.equal(invoice.dueCents, 35000)
  assert.equal(invoice.subtotalCents, 105000)
  assert.equal(receipt.dueCents, 0)
  assert.match(JSON.stringify(sections(receipt)), /180 min/)
  for (const doc of [draft, invoice, receipt]) {
    const pdf = await PDFDocument.load(await documentPDF(doc))
    assert.equal(pdf.getPageCount(), 1)
    assert.ok(pdf.getTitle().includes(doc.number || 'DRAFT'))
    assert.equal(pdf.getAuthor(), doc.issuer)
  }
  const large = { ...invoice, payments: Array(100).fill(invoice.payments[0]) }
  assert.ok((await PDFDocument.load(await documentPDF(large))).getPageCount() > 2)
})

test('billing status is live per project; snapshots stay immutable and are not double-counted', t => {
  const { s, p, act, funds, checkout, view } = fixture(t)
  const issue = (key, ledgerVersion, totalCents) => act('document', {
    id: p.id, kind: 'invoice', ledgerVersion, totalCents, requestId: key,
  })
  const preview = () => documentDraft(financeReport(s, artist), s.users, { id: p.id, kind: 'invoice' })
  const first = preview()
  issue('inv-1', first.ledgerVersion, first.totalCents)
  issue('inv-1', first.ledgerVersion, first.totalCents)
  assert.equal(view().documents.length, 1)
  assert.equal(view().documents[0].current.paymentStatus, 'unpaid')
  assert.equal(view().documents[0].current.stale, false)
  funds()
  const mid = preview()
  issue('inv-2', mid.ledgerVersion, mid.totalCents)
  assert.equal(view().documents.length, 2)
  const finance = financeReport(s, artist)
  const billing = billingMap(finance, [p.id])
  assert.equal(billing[p.id].paymentStatus, 'partial')
  assert.equal(billing[p.id].paidCents, 65000)
  assert.equal(billing[p.id].dueCents, 35000)
  const docs = view().documents.sort((a, b) => a.created.localeCompare(b.created))
  assert.equal(docs[0].paidCents, 0)
  assert.equal(docs[1].paidCents, 65000)
  assert.deepEqual(docs.map(doc => doc.current.stale), [true, false])
  assert.equal(docs[1].ledgerVersion, mid.ledgerVersion)
  for (const doc of docs) {
    assert.equal(doc.current.paidCents, 65000)
    const legacy = enrichDocument({ ...doc, ledgerVersion: undefined }, finance)
    assert.equal(legacy.current.stale, doc.current.stale)
    assert.equal(documentSnapshot(doc).paidCents, doc.paidCents)
  }
  checkout({ requestId: 'checkout-billing' })
  assert.equal(projectBilling(financeReport(s, artist), p.id).paymentStatus, 'paid')
  assert.equal(projectBilling(financeReport(s, artist), p.id).dueCents, 0)
  assert.doesNotMatch(JSON.stringify(view(collector).billing), /private-ledger/)
})

test('repeated expense and settlement requests do not duplicate rows', t => {
  const { s, act, view, terms, funds, checkout, report, p, post } = fixture(t)
  const agreement = terms()
  funds()
  checkout()
  const expense = {
    requestId: 'exp-dup', vendor: 'Vendor', category: 'Ink', date: today(), amountCents: 1200,
  }
  const { id: expenseId } = act('expense', expense)
  assert.equal(act('expense', expense).id, expenseId)
  assert.equal(view().expenses.filter(e => e.series === expenseId).length, 1)
  assert.throws(() => act('expense', { ...expense, amountCents: 1300 }), /different details/)
  const settlement = { agreement, requestId: 'settle-dup', expectedCents: 30000, amountCents: 30000, method: 'cash' }
  const { id: settlementId } = act('settle', settlement)
  assert.equal(report().dueCents, 0)
  assert.equal(act('settle', settlement).id, settlementId)
  assert.equal(s.studioSettlements.filter(r => r.requestId === 'settle-dup').length, 1)
  post('correction', 0, { reverses: p.ledger.at(-1).id })
  const creditDue = report(artist, { agreement }).dueCents
  assert.ok(creditDue < 0)
  act('settle', {
    agreement, requestId: 'credit', expectedCents: creditDue,
    amountCents: Math.abs(creditDue), method: 'transfer',
  })
  assert.equal(report(artist, { agreement }).dueCents, 0)
  assert.ok(report().settlements.some(r => r.amountCents < 0))
})
