// Presentation only: the ledger and commercial projections own accounting,
// permissions and period-end balances. Never infer income from a project's price.
import { filterFinance, financePeriod, formatCents } from './finance.mjs'
// As-of period uses projectBilling; live outstanding uses s.commercial.billing + documents[].current.
import { ledgerChanged, projectBilling } from './finance/invoices.mjs'
import { commercialReport } from './finance/studio.mjs'
import { prorate } from './finance/money.mjs'
import { businessZone, startOfDay } from './finance/expenses.mjs'
import { instants, localTime, shift, validDate } from './scheduling/time.mjs'

export function dateInput(value) {
  return localTime(value, businessZone).date
}

export function dateLabel(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: businessZone }).format(new Date(value))
}

export function rangeLabel({ from, to }) {
  const end = new Date(Date.parse(to) - 1)
  return dateInput(from) === dateInput(end)
    ? dateLabel(from)
    : `${dateLabel(from, { month: 'short', day: 'numeric', year: dateInput(end).slice(0, 4) === dateInput(from).slice(0, 4) ? undefined : 'numeric' })} – ${dateLabel(end)}`
}

function dayCount(from, to) {
  return (Date.parse(dateInput(to)) - Date.parse(dateInput(from))) / 86400000
}

// The picker shows inclusive local dates; all projections use [from, to).
// Calendar arithmetic keeps a 23/25-hour DST day a single reporting day.
export function reportRange(period, anchor = new Date(), end) {
  if (period !== 'custom') {
    const { from, to, previous } = financePeriod(period, {
      now: new Date(anchor).toISOString(), timeZone: businessZone,
    })
    return { period, from, to, previous }
  }
  if (!validDate(anchor) || !validDate(end) || end < anchor || anchor < '1900-01-01' || end > '2199-12-31')
    throw new Error('Choose dates between 1900 and 2199, with the start on or before the end.')
  const from = startOfDay(anchor)
  const to = startOfDay(shift(end, 1))
  return { period, from, to, previous: { from: startOfDay(shift(anchor, -dayCount(from, to))), to: from } }
}

export function moveRange(range, direction) {
  const { period, from, to } = range
  if (period !== 'custom') return reportRange(period, direction < 0 ? range.previous.from : to)
  const n = direction * dayCount(from, to)
  return reportRange(period, shift(dateInput(from), n), shift(dateInput(to), n - 1))
}

// Partial months and years at either edge stay clipped to the selected window.
export function intervals({ from, to }, unit) {
  const days = dayCount(from, to)
  const stride = days <= 14 ? 1 : Math.ceil(days / 12)
  const bins = []
  for (let date = from; date < to;) {
    const { date: day, time } = localTime(date, businessZone)
    const hour = Number(time.slice(0, 2))
    let next
    if (unit === 'year') next = startOfDay(`${Number(day.slice(0, 4)) + 1}-01-01`)
    else if (unit === 'month') next = startOfDay(shift(`${day.slice(0, 7)}-01`, 32).slice(0, 7) + '-01')
    else if (days === 1 && hour < 20)
      next = new Date(instants(day, `${String(hour + 4).padStart(2, '0')}:00`, businessZone)[0]).toISOString()
    else next = startOfDay(shift(day, stride))
    const end = next > to ? to : next
    const label = unit === 'year' ? day.slice(0, 4)
      : unit === 'month' ? dateLabel(date, { month: 'short', year: 'numeric' })
      : days === 1 ? dateLabel(date, { hour: 'numeric' })
      : days <= 7 ? dateLabel(date, { weekday: 'short' })
      : dateLabel(date, { month: 'short', day: 'numeric' })
    bins.push({ from: date, to: end, label })
    date = next
  }
  return bins
}

export function taxEstimate(incomeCents, basisPoints) {
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10000)
    throw new Error('Choose a percentage between 0 and 100.')
  return prorate(Math.max(incomeCents, 0), basisPoints, 10000)
}

export function metricValue(key, value) {
  if (value == null) return '—'
  if (key.endsWith('Minutes')) {
    const minutes = Math.abs(value)
    return `${value < 0 ? '−' : ''}${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`
  }
  return key.endsWith('Cents') ? formatCents(value) : String(value)
}

// A column may appear only in the machine-readable export. The PDF embeds
// that same UTF-8 CSV, including the original names and full audit references.
const column = (key, label, width = 1) => ({ key, label, width })
const date = column('date', 'Date', 1.1)
const project = column('projectName', 'Project', 1.65)
const client = column('clientName', 'Client', 1.4)
const kind = column('kind', 'Type', 1.15)
const amount = column('amountCents', 'Amount')
const cash = column('cashCents', 'Cash')
const earned = column('earnedCents', 'Earned')
const tips = column('tipCents', 'Tips')
const fees = column('feeCents', 'Fees')
const commission = column('commissionCents', 'Commission')
const rent = column('rentCents', 'Rent')
const expenses = column('expenseCents', 'Expenses')
const profit = column('operatingProfitCents', 'Est. profit')
const takeHome = column('takeHomeCents', 'Est. take-home', 1.2)
const reference = column('id', 'Record ID', 0)
const source = [reference, column('created', 'Timestamp (ISO)', 0), column('project', 'Project ID', 0), column('client', 'Client ID', 0)]
const audit = [column('reverses', 'Corrects ID', 0), column('refundOf', 'Refunds ID', 0), column('session', 'Session ID', 0), column('appointment', 'Appointment ID', 0)]

function latestInvoiceDocs(documents) {
  const latest = new Map()
  for (const doc of documents) {
    if (doc.kind !== 'invoice') continue
    const prev = latest.get(doc.project)
    if (!prev || prev.created < doc.created) latest.set(doc.project, doc)
  }
  return [...latest.values()]
}

// Issued IN-* only; one row per project (latest issue). Never sum snapshots.
// `to` set → ledger as-of period end via projectBilling(filterFinance(...)).
// `to` omitted → s.commercial.billing + documents[].current (live view).
export function outstandingIssuedInvoices(s, me, { to } = {}) {
  if (me.role !== 'artist' || !s.finance) return []
  const names = new Map((s.users || []).map((u) => [u.id, u.name]))
  const scoped = to ? commercialReport(s.commercial, { to }).documents : (s.commercial?.documents || [])
  const financeAtEnd = to ? filterFinance(s.finance, { to }, commercialReport(s.commercial, { to })) : null
  const billing = s.commercial?.billing || {}
  const rows = []
  for (const doc of latestInvoiceDocs(scoped)) {
    const live = financeAtEnd
      ? projectBilling(financeAtEnd, doc.project)
      : (billing[doc.project] || doc.current)
    if (!live?.dueCents) continue
    const meta = financeAtEnd?.projects.find((p) => p.project === doc.project)
      || s.finance.projects.find((p) => p.project === doc.project)
    rows.push({
      ...doc,
      date: dateInput(doc.created),
      projectName: doc.title || meta?.title,
      clientName: names.get(doc.client),
      issuedDueCents: doc.dueCents,
      paidCents: live.paidCents,
      totalCents: live.totalCents,
      dueCents: live.dueCents,
      paymentStatus: live.paymentStatus,
      stale: ledgerChanged(doc, live),
    })
  }
  return rows.sort((a, b) => b.created.localeCompare(a.created))
}

export const reportCatalog = {
  artist: [
    'profit-loss', 'income-expenses', 'cash', 'invoices', 'deposits', 'prepaid',
    'artist-settlements', 'studio-settlements', 'transactions', 'accountant', 'monthly', 'annual',
  ],
  studio: [
    'profit-loss', 'income-expenses', 'cash', 'artist-settlements', 'studio-settlements',
    'transactions', 'accountant', 'monthly', 'annual',
  ],
}

export function snapshot(s, me, filters) {
  if (!['artist', 'studio'].includes(me.role)) throw new Error('Finance is for artists and studios.')
  const commercial = commercialReport(s.commercial, filters)
  if (me.role === 'studio') {
    // Never join a studio projection to client, project, or artist ledger data.
    const { studioCents, settledCents, dueCents, commissionCents, rentCents, expenseCents } = commercial
    const totals = { studioCents, settledCents, dueCents, commissionCents, rentCents, expenseCents,
      operatingProfitCents: studioCents - expenseCents }
    return { totals, commercial }
  }
  return { ...filterFinance(s.finance, filters, commercial), commercial }
}

// Single journal for the interactive drilldowns and accountant reconciliation.
// Keep each economic event on one row; an accrual is not a second cash receipt.
export function journal(s, me, report) {
  const names = new Map(s.users.map((u) => [u.id, u.name]))
  const artist = me.role === 'artist'
  const projects = new Map(artist ? report.projects.map((p) => [p.project, p.title]) : [])
  const rows = []
  const add = (line, kind, fields) => {
    const { id, created, method, agreement } = line
    const party = artist ? line.studio : line.artist
    const artistFields = artist && {
      project: line.project, projectName: projects.get(line.project),
      client: line.client, clientName: names.get(line.client),
    }
    const partyName = names.get(party)
    rows.push({
      ...artistFields, ...fields, id, created, method, agreement, kind, date: dateInput(created),
      partyName, party, detail: fields.vendor || artistFields?.projectName || partyName || fields.category || kind,
    })
  }
  if (artist) {
    for (const line of report.transactions) {
      const {
        cashCents, earnedCents, tipCents, feeCents, grossSalesCents, refundCents, paymentCents,
        depositCents, depositReceivedCents, depositAppliedCents, bankCents, bankAppliedCents, bankPurchasedCents,
        bankTransferredCents, minutes, billableMinutes, sessions, session, appointment, reverses, refundOf, note, managed,
      } = line
      add(line, line.kind, {
        cashCents, earnedCents, tipCents, feeCents, grossSalesCents, refundCents, paymentCents,
        depositCents, depositReceivedCents, depositAppliedCents, bankCents, bankAppliedCents, bankPurchasedCents,
        bankTransferredCents, minutes, billableMinutes, sessions, session, appointment, reverses, refundOf, note, managed,
        operatingProfitCents: earnedCents - feeCents, takeHomeCents: earnedCents - feeCents + tipCents,
      })
    }
  }
  for (const line of report.commercial.expenses) {
    add(line, 'expense', {
      category: line.category, vendor: line.vendor, expenseCents: line.amountCents,
      operatingProfitCents: -line.amountCents, takeHomeCents: artist ? -line.amountCents : undefined,
    })
  }
  for (const line of report.commercial.shares) {
    const { commissionCents, rentCents, amountCents } = line
    add(line, 'accrual', {
      commissionCents, rentCents, studioCents: amountCents, dueCents: amountCents,
      operatingProfitCents: artist ? -amountCents : amountCents, takeHomeCents: artist ? -amountCents : undefined,
    })
  }
  for (const line of report.commercial.settlements) {
    add(line, 'settlement', { settledCents: line.amountCents, dueCents: -line.amountCents })
  }
  return rows.sort((a, b) => b.created.localeCompare(a.created))
}

const accrued = column('studioCents', 'Accrued')
const settled = column('settledCents', 'Settled')
const due = column('dueCents', 'Due')
const detail = column('detail', 'Description', 1.75)
const method = column('method', 'Method')
const category = column('category', 'Category', 1.35)
const hidden = (c) => ({ ...c, width: 0 })
const gross = column('grossSalesCents', 'Gross sales')
const refunds = column('refundCents', 'Refunds')
const received = column('depositReceivedCents', 'Collected')
const applied = column('depositAppliedCents', 'Applied')
const held = column('depositCents', 'Unapplied')
const bank = column('bankCents', 'Bank value')
const movements = [gross, refunds, column('paymentCents', 'Direct payments'), column('depositCents', 'Deposit change'),
  column('depositReceivedCents', 'Deposit collected'), column('depositAppliedCents', 'Deposit applied'),
  column('bankCents', 'Bank change'), column('bankPurchasedCents', 'Bank purchased'), column('bankAppliedCents', 'Bank applied'),
  column('bankTransferredCents', 'Bank transferred to project credit'),
  column('minutes', 'Bank minute change'), column('billableMinutes', 'Billable minutes'), column('sessions', 'Sessions')]

export function buildReports(s, me, { from, to }, reserve = null) {
  const filters = { from, to }
  const data = snapshot(s, me, filters)
  const { totals: t } = data
  const rows = journal(s, me, data)
  const artist = me.role === 'artist'
  const party = column('partyName', artist ? 'Studio' : 'Artist', 1.75)
  const agreement = [column('agreement', 'Agreement ID', 0), column('party', 'Counterparty ID', 0)]
  const ids = artist ? source : source.slice(0, 2)
  const reports = []
  const add = (id, title, note, columns, records, summary) => {
    reports.push({ id, title, note, columns, rows: records, summary, from, to, owner: me.name, demo: !!s.demo })
  }
  const summary = (label, cents) => `${label}   ${formatCents(cents)}`
  const base = artist ? t.takeHomeCents : t.operatingProfitCents
  const statement = [
    ...(artist ? [
      ['Earned service revenue', t.earnedCents, 'Work delivered, net of service reversals. Excludes unearned advances.'],
      ['Processing fees', -t.feeCents, 'Recorded processor charges.'],
      ['Studio commissions', -t.commissionCents, 'Accrued on eligible services under studio terms.'],
      ['Booth rent', -t.rentCents, 'Accrued rent under studio terms.'],
    ] : [
      ['Commission income', t.commissionCents, 'Authorized commissions accrued.'],
      ['Booth rent income', t.rentCents, 'Authorized booth rent accrued.'],
    ]),
    ['Business expenses', -t.expenseCents, 'Recorded expenses, including recurring occurrences.'],
    ['Estimated operating profit', t.operatingProfitCents, 'Earned income less operating costs.'],
    ...(artist ? [
      ['Tips', t.tipCents, 'Tips, net of reversals.'],
      ['Estimated artist take-home', t.takeHomeCents, 'Operating profit plus tips, before taxes.'],
    ] : []),
  ]
  if (reserve != null) {
    const estimated = taxEstimate(base, reserve)
    statement.push(['Estimated tax reserve', -estimated, `${reserve / 100}% of positive ${artist ? 'take-home' : 'operating profit'}. For planning only, not tax advice.`],
      ['After reserve', base - estimated, 'Estimate only. No funds were transferred.'])
  }
  const net = summary('Estimated operating profit', t.operatingProfitCents)
  add('profit-loss', 'Profit & loss', 'Accrual view. Subtotals are not additional income. Estimates are not tax advice.',
    [column('item', 'Line item', 2), column('basis', 'Basis', 3.5), amount],
    statement.map(([item, amountCents, basis]) => ({ item, amountCents, basis })), net)
  const activity = rows.filter((r) => r.kind !== 'settlement')
  add('income-expenses', 'Income & expenses', 'Operating contributions by entry, excluding settlement transfers.',
    [date, detail, category, ...(artist ? [earned, tips, fees] : []), commission, rent, expenses, profit, ...ids],
    activity.filter((r) => r.operatingProfitCents || r.earnedCents || r.tipCents || r.feeCents), net)
  const receipts = artist ? rows.filter((r) => r.cashCents || r.feeCents) : rows.filter((r) => r.settledCents)
  add('cash', 'Cash collected', artist ? 'Client receipts including tips, net of refunds, before fees. Not earned revenue.'
    : 'Posted settlement receipts, not accruals.',
    [date, kind, detail, method, ...(artist ? [tips, refunds, fees, cash] : [settled]), ...ids], receipts,
    summary('Collected', artist ? t.cashCents : t.settledCents))
  if (artist) {
    const users = new Map(s.users.map((u) => [u.id, u.name]))
    const projects = data.projects.map((p) => ({ ...p, projectName: p.title, clientName: users.get(p.client) }))
    const open = outstandingIssuedInvoices(s, me, { to })
    add('invoices', 'Outstanding invoices', 'Issued IN-* only, live balance as of period end. Unpaid quotes without an invoice are omitted. Not revenue.',
      [date, column('number', 'Invoice', 1.5), project, client, column('totalCents', 'Invoice total'),
        column('paidCents', 'Paid'), due, column('paymentStatus', 'Status'), column('issuedDueCents', 'Due at issue', 0),
        column('ledgerVersion', 'Issue ledger version', 0), column('stale', 'Ledger changed since issue', 0), ...ids],
      open, summary('Issued balance due', open.reduce((sum, r) => sum + r.dueCents, 0)))
    add('deposits', 'Deposits', 'Period collections and applications, with unapplied balances at period end.',
      [project, client, received, applied, held, ...source.slice(2)],
      projects.filter((p) => p.depositCents || p.depositReceivedCents || p.depositAppliedCents),
      summary('Unapplied deposits', t.depositCents))
    add('prepaid', 'Prepaid obligations', 'Period-end balances owed in services. Not earned revenue.',
      [project, client, column('bankMinutes', 'Bank minutes'), bank, held, column('paymentHeldCents', 'Other advances'),
        column('obligationCents', 'Total held'), ...source.slice(2)],
      projects.filter((p) => p.obligationCents || p.bankMinutes), summary('Total obligations', t.obligationCents))
  }
  add('artist-settlements', 'Artist settlements', 'Artist obligations accrued to studios. Adjustments retain their sign.',
    [date, party, commission, rent, accrued, ...agreement, ...ids], rows.filter((r) => r.kind === 'accrual'),
    summary('Accrued', t.studioCents ?? data.commercial.studioCents))
  add('studio-settlements', 'Studio settlements', 'Posted settlement transfers. Period difference excludes any opening balance.',
    [date, party, method, settled, ...agreement, ...ids], rows.filter((r) => r.kind === 'settlement'),
    `${summary('Settled', data.commercial.settledCents)}    /    ${summary('Period difference', data.commercial.dueCents)}`)
  const ledger = artist ? [cash, earned, tips, fees, accrued] : [commission, rent, accrued]
  const extra = artist ? [...movements.map(hidden), hidden(client), hidden(project), ...audit] : []
  add('transactions', 'Transactions', 'All entries by posting date. Cash and earned amounts are separate measures.',
    [date, kind, detail, ...ledger, expenses, settled, hidden(method), ...extra, ...ids], rows)
  add('accountant', 'Accountant export', 'Journal with separate cash, accrued revenue, costs and settlements. Full references in CSV.',
    [date, kind, detail, ...(artist ? [cash, earned, tips, fees] : []), commission, rent, expenses, settled, profit,
      ...(artist ? [hidden(takeHome)] : []), hidden(category), hidden(method), hidden(party), ...agreement, ...extra, ...ids], rows, net)
  for (const unit of ['month', 'year']) {
    const monthly = unit === 'month'
    const columns = artist ? [gross, cash, earned, tips, fees, commission, rent, expenses, profit, takeHome]
      : [commission, rent, accrued, settled, due, expenses, profit]
    add(monthly ? 'monthly' : 'annual', monthly ? 'Monthly summary' : 'Annual summary',
      'Calendar periods clipped to the selected range. Cash and income are not additive.',
      [column('label', 'Period', 1.3), ...columns, column('from', 'Period start', 0), column('to', 'Period end (exclusive)', 0)],
      intervals(filters, unit).map((bin) => ({ ...bin, ...snapshot(s, me, bin).totals })), net)
  }
  const allowed = new Set(reportCatalog[artist ? 'artist' : 'studio'])
  return reports.filter((r) => allowed.has(r.id))
}

function csvCell(value) {
  if (value == null) return ''
  if (typeof value === 'number') return String(value)
  const text = String(value)
  // Quoting alone does not stop spreadsheets evaluating user-provided formulas.
  const prefix = /^[\t\r\n]|^\s*[=+@-]/u.test(text) ? "'" : ''
  return `"${prefix}${text.replaceAll('"', '""')}"`
}

export function reportCSV({ columns, rows, from, to, owner, demo }) {
  const header = columns.map(({ key, label }) => label + (key.endsWith('Cents') ? ' (USD)' : ''))
  const lines = [[...header, 'Account', 'From (inclusive)', 'To (exclusive)', 'Demo'].map(csvCell).join(',')]
  for (const row of rows) {
    const cells = columns.map(({ key }) => {
      const value = row[key]
      return value != null && key.endsWith('Cents') ? (value / 100).toFixed(2) : csvCell(value)
    })
    lines.push([...cells, ...[owner, from, to, demo ? 'Yes' : 'No'].map(csvCell)].join(','))
  }
  return lines.join('\r\n') + '\r\n'
}

export async function reportPDF(report) {
  const pdfLib = globalThis.PDFLib ?? await import('pdf-lib')
  const { PDFDocument, StandardFonts, rgb } = pdfLib
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Backpiece • ${report.title}`)
  pdf.setAuthor('Backpiece')
  await pdf.attach(new TextEncoder().encode(reportCSV(report)), `${report.id}.csv`, { mimeType: 'text/csv' })
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const supported = new Set(font.getCharacterSet())
  const printable = (value) => Array.from(String(value).replace(/\s+/g, ' '), (c) =>
    supported.has(c.codePointAt(0)) ? c : '?').join('')
  const ink = rgb(.09, .09, .09)
  const grey = rgb(.34, .34, .36)
  const coral = rgb(.95, .32, .21)
  const light = rgb(.96, .96, .95)
  const white = rgb(1, 1, 1)
  const width = 792, height = 612, margin = 34, inner = width - 2 * margin
  const columns = report.columns.filter((c) => c.width)
  const scale = inner / columns.reduce((sum, c) => sum + c.width, 0)
  const numeric = (key) => /Cents$|Minutes$|^minutes$|^sessions$/.test(key)
  let page, y
  function text(value, x, top, size, face = font, color = ink, right = false) {
    const str = printable(value)
    page.drawText(str, { x: right ? x - face.widthOfTextAtSize(str, size) : x, y: height - top, size, font: face, color })
  }
  function box(x, top, w, h, color) {
    page.drawRectangle({ x, y: height - top - h, width: w, height: h, color })
  }
  function wrap(value, w, size, face) {
    const lines = []
    let rest = printable(value)
    while (rest) {
      let length = Math.min(rest.length, Math.floor(w / size * 5))
      while (length > 1 && face.widthOfTextAtSize(rest.slice(0, length), size) > w) length--
      if (length < rest.length) {
        const space = rest.lastIndexOf(' ', length)
        if (space > 0) length = space
      }
      lines.push(rest.slice(0, length))
      rest = rest.slice(length).trimStart()
    }
    return lines
  }
  function drawRow(cells, header, shaded) {
    const face = header ? bold : font
    const size = header ? 8.5 : 9
    const lines = cells.map((cell, i) => wrap(cell, columns[i].width * scale - 12, size, face))
    const h = Math.max(1, ...lines.map((l) => l.length)) * 12 + 12
    if (!header && y + h > height - 50) newPage()
    if (header || shaded) box(margin, y, inner, h, header ? ink : light)
    let x = margin
    lines.forEach((parts, i) => {
      const w = columns[i].width * scale
      const right = numeric(columns[i].key)
      parts.forEach((part, j) => text(part, x + (right ? w - 6 : 6), y + 15 + j * 12, size, face, header ? white : ink, right))
      x += w
    })
    y += h
  }
  function newPage() {
    page = pdf.addPage([width, height])
    box(margin, 28, 14, 4, coral)
    text('BACKPIECE    /    FINANCE', margin + 21, 34, 9, bold)
    text(`${report.demo ? 'DEMO    /    ' : ''}${rangeLabel(report)}    /    USD`, width - margin, 34, 10, bold, grey, true)
    text(report.title, margin, 70, 24, bold)
    y = 91
    for (const line of wrap(`${report.owner}   /   ${report.note}`, inner, 10, font)) {
      text(line, margin, y, 10, font, grey)
      y += 13
    }
    y += 5
    drawRow(columns.map((c) => c.label), true)
  }
  newPage()
  report.rows.forEach((row, index) => {
    drawRow(columns.map(({ key }) => row[key] == null ? '—'
      : key.endsWith('Cents') ? formatCents(row[key]) : row[key]), false, index % 2 === 1)
  })
  if (!report.rows.length) text('No matching records in this period.', margin + 6, y + 22, 10, font, grey)
  if (report.summary) {
    if (y > height - 92) newPage()
    box(margin, y + 5, inner, 1, coral)
    text(report.summary, width - margin, y + 26, 11, bold, ink, true)
  }
  pdf.getPages().forEach((p, index, pages) => {
    page = p
    box(margin, height - 39, inner, 1, light)
    text(`${report.rows.length} records   /   Full values and references in attached UTF-8 CSV   /   ${businessZone}`, margin, height - 23, 8.5, font, grey)
    text(`${index + 1}  /  ${pages.length}`, width - margin, height - 23, 9, bold, ink, true)
  })
  return pdf.save()
}
