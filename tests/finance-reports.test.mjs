import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib'
import { checkoutSession, filterFinance, financeReport, postTransaction } from '../lib/finance.mjs'
import { billingMap, enrichDocument } from '../lib/finance/invoices.mjs'
import { commercialReport } from '../lib/finance/studio.mjs'
import {
  buildReports, dateInput, intervals, journal, metricValue, moveRange, outstandingIssuedInvoices, reportCatalog,
  reportCSV, reportPDF, reportRange, snapshot, taxEstimate,
} from '../lib/finance-reports.mjs'

const artist = { id: 'artist', name: 'Artist', role: 'artist' }
const studio = { id: 'studio', name: 'Studio', role: 'studio' }
const client = { id: 'client-private', name: 'Client-private', role: 'collector' }
const range = reportRange('month', '2026-03-14T12:00:00Z')
const created = '2026-03-02T15:00:00.000Z'
const invoice = { kind: 'invoice', project: 'project-private', created, client: client.id, dueCents: 100000 }

function fixture() {
  const p = {
    id: invoice.project, artist: artist.id, collector: client.id, title: 'Private tattoo',
    created: '2026-02-01T12:00:00.000Z', status: 'active', price: 1000, rate: 100, deposit: 100,
    sessions: [], ledger: [], appointments: [{ id: 'booking', status: 'scheduled', start: '2026-03-20T17:00:00.000Z', minutes: 90 }],
  }
  const add = (kind, amountCents, fields) => postTransaction(p, { kind, author: artist.id, created, amountCents, ...fields })
  add('deposit', 10000, { created: '2026-02-28T18:00:00.000Z' })
  add('purchase', 20000, { minutes: 120, feeCents: 250 })
  checkoutSession(p, { id: 'session', minutes: 120, created }, {
    used: 60, chargeCents: 20000, depositAppliedCents: 5000, paymentCents: 4000, tipCents: 1200,
  })
  const tip = add('tip', 500)
  add('refund', 100, { refundOf: tip.id, note: 'Error' })
  add('payment', 2000, { created: range.to })
  const terms = { artist: artist.id, studio: studio.id, agreement: 'agreement', created }
  const commercial = {
    expenses: [{ id: 'expense', created, category: 'Ink', vendor: '=SUM(9, "x")', amountCents: 1000, receipt: 'receipt-private' }],
    shares: [{ ...terms, id: 'share', rentCents: 2000, commissionCents: 4000, amountCents: 6000 }],
    settlements: [{ ...terms, id: 'posted', method: 'cash', amountCents: 3000 }],
    documents: [{ ...invoice, number: 'old' }, { ...invoice, number: 'latest', created: '2026-03-03T15:00:00.000Z' }],
  }
  return { users: [artist, studio, client], commercial, finance: financeReport({ projects: [p] }, artist) }
}

test('calendar presets, custom inclusive dates and contiguous intervals use Mountain Time over DST', () => {
  assert.equal(range.from, '2026-03-01T07:00:00.000Z')
  assert.equal(range.to, '2026-04-01T06:00:00.000Z')
  for (const period of ['day', 'week', 'month', 'quarter', 'year']) {
    const current = reportRange(period, '2026-03-08T13:00:00Z')
    const prev = moveRange(current, -1)
    assert.equal(prev.to, current.from)
    assert.equal(prev.from, current.previous.from)
    assert.equal(moveRange(prev, 1).to, current.to)
  }
  for (const day of ['2026-03-08', '2026-11-01']) {
    const one = reportRange('custom', day, day)
    assert.equal(dateInput(one.previous.from), day === '2026-03-08' ? '2026-03-07' : '2026-10-31')
    const parts = intervals(one)
    assert.equal(parts.length, 6)
    assert.equal(parts.at(-1).to, one.to)
  }
  const custom = reportRange('custom', '2025-12-25', '2026-03-10')
  for (const unit of [undefined, 'month', 'year']) {
    const bins = intervals(custom, unit)
    assert.equal(bins[0].from, custom.from)
    assert.equal(bins.at(-1).to, custom.to)
    assert.ok(bins.every((bin, i) => bin.from < bin.to && (!i || bin.from === bins[i - 1].to)))
  }
  assert.throws(() => reportRange('custom', '2026-03-02', '2026-03-01'))
  assert.throws(() => reportRange('custom', '2026-02-29', '2026-03-01'))
})

test('signed journal reconciles to the core; opening balances, tips and settlements are not service sales', () => {
  const s = fixture()
  const report = snapshot(s, artist, { ...range, now: created })
  const rows = journal(s, artist, report)
  const expected = {
    cashCents: 25600, earnedCents: 20000, grossSalesCents: 20000, refundCents: 100, tipCents: 1600,
    depositReceivedCents: 0, feeCents: 250, commissionCents: 4000, rentCents: 2000, expenseCents: 1000,
    operatingProfitCents: 12750, takeHomeCents: 14350, sessions: 1, billableMinutes: 120,
  }
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(report.totals[key], value, key)
    assert.equal(rows.reduce((sum, row) => sum + (row[key] || 0), 0), value, key)
  }
  for (const [key, value] of Object.entries({
    bankMinutes: 60, bankCents: 10000, depositCents: 5000, obligationCents: 15000, outstandingCents: 1000,
    averageSessionCents: 20000, effectiveHourlyCents: 10000, upcomingMinutes: 90, scheduledCents: 15000,
  })) assert.equal(report.totals[key], value, key)
  assert.equal(metricValue('bankMinutes', 95), '1h 35m')
  assert.equal(snapshot(s, artist, range.previous).totals.depositReceivedCents, 10000)
  const reports = Object.fromEntries(buildReports(s, artist, range, 2500).map((r) => [r.id, r]))
  assert.equal(reports['profit-loss'].rows.at(-1).amountCents, 10762)
  assert.equal(reports.invoices.rows.length, 1)
  assert.equal(reports.invoices.rows[0].number, 'latest')
  assert.ok(reports.invoices.rows[0].dueCents > 0)
  assert.notEqual(reports.invoices.rows[0].issuedDueCents, reports.invoices.rows[0].dueCents)
  assert.ok(reports.invoices.rows[0].stale)
  assert.equal(reports.deposits.rows[0].depositAppliedCents, 5000)
  assert.equal(reports.prepaid.rows[0].obligationCents, 15000)
  assert.equal(reports.annual.rows[0].takeHomeCents, 14350)
  assert.equal(reports.monthly.rows[0].cashCents, 25600)
  assert.equal(taxEstimate(-100, 2500), 0)
  assert.throws(() => taxEstimate(100, 10001))
  const prev = snapshot(s, artist, range.previous).totals
  const direct = filterFinance(s.finance, range.previous, commercialReport(s.commercial, range.previous)).totals
  assert.deepEqual(prev, direct)
})

function commercialView(finance, commercial) {
  const raw = commercial.documents || []
  const documents = raw.map((d) => enrichDocument(d, finance))
  return { ...commercial, documents, billing: billingMap(finance, [...new Set(raw.map((d) => d.project))]) }
}

test('issued invoices require IN-* and live due; quotes and cleared issues are excluded', () => {
  const quotedOnly = {
    id: 'no-invoice', artist: artist.id, collector: client.id, title: 'Quote only',
    created: '2026-02-01T12:00:00.000Z', status: 'accepted', price: 500, rate: 50, deposit: 50,
    sessions: [], ledger: [], appointments: [],
  }
  postTransaction(quotedOnly, { kind: 'deposit', author: artist.id, created, amountCents: 5000 })
  const p = {
    id: invoice.project, artist: artist.id, collector: client.id, title: 'Private tattoo',
    created: '2026-02-01T12:00:00.000Z', status: 'active', price: 1000, rate: 100, deposit: 100,
    sessions: [], ledger: [], appointments: [],
  }
  postTransaction(p, { kind: 'deposit', author: artist.id, created: '2026-02-28T18:00:00.000Z', amountCents: 10000 })
  postTransaction(p, { kind: 'payment', author: artist.id, created: '2026-03-02T16:00:00.000Z', amountCents: 90000 })
  const finance = financeReport({ projects: [quotedOnly, p] }, artist)
  const rawDocs = [
    { ...invoice, project: p.id, title: p.title, number: 'IN-OLD', created: '2026-03-01T10:00:00.000Z', dueCents: 90000, ledgerVersion: `1:${p.ledger[0].id}` },
    { ...invoice, project: p.id, title: p.title, number: 'IN-NEW', created: '2026-03-03T10:00:00.000Z', dueCents: 90000, ledgerVersion: '1:a' },
  ]
  const state = {
    users: [artist, client],
    finance,
    commercial: commercialView(finance, { ...fixture().commercial, documents: rawDocs }),
  }
  assert.equal(outstandingIssuedInvoices(state, artist, { to: range.to }).length, 0)
  assert.equal(outstandingIssuedInvoices(state, artist).length, 0)
  const mid = outstandingIssuedInvoices(state, artist, { to: '2026-03-02T12:00:00.000Z' })
  assert.equal(mid.length, 1)
  assert.equal(mid[0].number, 'IN-OLD')
  assert.ok(mid[0].dueCents > 0)
  assert.equal(mid[0].current.stale, true)
  assert.equal(mid[0].stale, false, 'later payments cannot change historical reporting')
  assert.equal(outstandingIssuedInvoices(state, artist, { to: range.to })
    .filter((r) => r.project === quotedOnly.id).length, 0)
  assert.ok(rawDocs.length > 1 && mid.length === 1, 'latest issue only; never aggregate snapshots')
})

test('accountant CSV distinguishes converted prepaid credit from service and cash', () => {
  const p = {
    id: 'transfer', artist: artist.id, collector: client.id, title: 'Transfer', created,
    status: 'active', price: 500, sessions: [], ledger: [], appointments: [],
  }
  postTransaction(p, { author: artist.id, created, kind: 'purchase', minutes: 60, amountCents: 10001 })
  postTransaction(p, { author: artist.id, created, kind: 'adjustment', minutes: -60, note: 'Convert to credit' })
  const s = { users: [artist, client], finance: financeReport({ projects: [p] }, artist) }
  const report = buildReports(s, artist, range).find(r => r.id === 'accountant')
  const { bankTransferredCents, cashCents, earnedCents, takeHomeCents } = report.rows.find(r => r.kind === 'adjustment')
  assert.deepEqual([bankTransferredCents, cashCents, earnedCents, takeHomeCents], [10001, 0, 0, 0])
  const csv = reportCSV(report)
  assert.match(csv, /Bank transferred to project credit \(USD\)/)
  assert.match(csv, /Est\. take-home \(USD\)/)
})

test('download catalog counts by role', () => {
  const s = fixture()
  assert.deepEqual(buildReports(s, artist, range).map((r) => r.id), reportCatalog.artist)
  assert.equal(reportCatalog.artist.length, 12)
  assert.deepEqual(buildReports(s, studio, range).map((r) => r.id), reportCatalog.studio)
  assert.equal(reportCatalog.studio.length, 9)
})

test('studio sees authorized accruals and posted receipts only, even with artist data present', () => {
  const s = fixture()
  const data = snapshot(s, studio, range)
  assert.equal(data.totals.operatingProfitCents, 5000)
  assert.equal(data.totals.dueCents, 3000)
  assert.equal(data.totals.settledCents, 3000)
  assert.equal(data.projects, undefined)
  const reports = buildReports(s, studio, range)
  assert.ok(!reports.some((r) => ['deposits', 'invoices', 'prepaid'].includes(r.id)))
  for (const report of reports) {
    assert.doesNotMatch(reportCSV(report), /private|client|project|invoice|take-home/i)
  }
  assert.throws(() => buildReports(s, client, range))
})

test('all reports produce spreadsheet-safe CSV and real PDFs with matching embedded data', async () => {
  const reports = buildReports(fixture(), artist, range)
  assert.equal(reports.length, 12)
  for (const report of reports) {
    const csv = reportCSV(report)
    assert.doesNotMatch(csv, /receipt-private|undefined|NaN/)
    if (report.id === 'accountant') {
      assert.ok(csv.includes(`"'=SUM(9, ""x"")"`))
      assert.match(csv, /-1\.00,/)
    }
    const bytes = await reportPDF(report)
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-')
    const pdf = await PDFDocument.load(bytes)
    assert.ok(pdf.getPageCount() > 0)
    assert.ok(pdf.getTitle().includes(report.title))
    const names = pdf.catalog.lookup(PDFName.of('Names')).lookup(PDFName.of('EmbeddedFiles')).lookup(PDFName.of('Names'))
    const file = names.lookup(1).lookup(PDFName.of('EF')).lookup(PDFName.of('F'))
    assert.equal(new TextDecoder().decode(decodePDFRawStream(file).decode()), csv)
  }
})

test('PDF paginates long records and supports empty reports without fake entries', async () => {
  const empty = buildReports({ users: [] }, artist, range).find((r) => r.id === 'transactions')
  assert.equal(empty.rows.length, 0)
  assert.equal((await PDFDocument.load(await reportPDF(empty))).getPageCount(), 1)
  const long = { ...empty, rows: Array.from({ length: 75 }, () => ({ detail: 'Étude — 🖋 ' + 'Title'.repeat(20) })) }
  assert.ok((await PDFDocument.load(await reportPDF(long))).getPageCount() > 3)
})
