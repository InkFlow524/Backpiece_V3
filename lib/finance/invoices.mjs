import { now, text, uid } from '../common.mjs'
import { financeReport } from '../finance.mjs'
import { check, integer } from './money.mjs'
import { commercialKey, sameRequest } from './idempotency.mjs'
import { actExpense, viewExpenses } from './expenses.mjs'
import { actStudio, viewStudio } from './studio.mjs'

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)

function liveLedger(finance, projectId) {
  const project = finance.projects.find(p => p.project === projectId)
  if (!project) return null
  const transactions = finance.transactions.filter(t => t.project === projectId)
  const paidCents = sum(transactions.filter(t => t.cashCents), 'cashCents')
  const tipCents = sum(transactions.filter(t => t.tipCents), 'tipCents')
  const totalCents = project.priceCents + tipCents
  const ledgerVersion = `${transactions.length}:${transactions.at(-1)?.id || ''}`
  let paymentStatus = 'unpaid'
  if (project.balanceCents <= 0 && project.outstandingCents <= 0) {
    paymentStatus = paidCents > totalCents ? 'credit' : 'paid'
  } else if (paidCents > tipCents) paymentStatus = 'partial'
  return {
    project: projectId, paidCents, tipCents, totalCents,
    balanceCents: project.balanceCents, outstandingCents: project.outstandingCents,
    dueCents: project.balanceCents,
    creditCents: Math.max(0, paidCents - totalCents),
    ledgerVersion, paymentStatus,
  }
}

// Live balances come from the project ledger once per project, never by summing documents.
export function projectBilling(finance, projectId) {
  return liveLedger(finance, projectId)
}

export function billingMap(finance, projectIds) {
  return Object.fromEntries(
    projectIds.map(id => [id, liveLedger(finance, id)]).filter(([, value]) => value),
  )
}

export function ledgerChanged(doc, ledger) {
  if (doc.ledgerVersion) return doc.ledgerVersion !== ledger.ledgerVersion
  // Older issued copies omitted the version. Compare only what was captured.
  return ['paidCents', 'tipCents', 'dueCents', 'outstandingCents'].some(
    key => doc[key] != null && doc[key] !== ledger[key],
  )
}

export function enrichDocument(doc, finance) {
  const current = liveLedger(finance, doc.project)
  return {
    ...doc,
    current: current && {
      ...current,
      stale: ledgerChanged(doc, current),
    },
  }
}

export function documentSnapshot(doc) {
  if (!doc?.current) return doc
  const { current, ...snapshot } = doc
  return snapshot
}

// Build from the canonical project projection on both preview and issue. Only
// explicitly selected fields can leave the business side of the ledger.
export function billable(project) {
  return project?.priceCents > 0 && ['accepted', 'active', 'completed'].includes(project.status)
}

export function documentDraft(finance, users, input) {
  const project = finance.projects.find(p => p.project === input.id)
  check(billable(project), 'Choose a quoted project.')
  check(['invoice', 'receipt'].includes(input.kind), 'Choose an invoice or receipt.')
  const transactions = finance.transactions.filter(t => t.project === project.project)
    .sort((a, b) => a.created.localeCompare(b.created))
  const payments = transactions.filter(t => t.cashCents).map(({ created, kind, method, cashCents, tipCents }) =>
    ({ created, kind, method, cashCents, tipCents }))
  const sessions = transactions.filter(t => t.billableMinutes || t.earnedCents)
    .map(({ created, kind, billableMinutes, earnedCents }) => ({ created, kind, billableMinutes, earnedCents }))
  const paidCents = sum(payments, 'cashCents')
  check(input.kind !== 'receipt' || paidCents > 0, 'A receipt requires a recorded payment.')
  const artist = users.find(u => u.id === project.artist)
  const client = users.find(u => u.id === project.client)
  const discountCents = integer(input.discountCents ?? 0, 'discount cents', 0, 100000000)
  const taxCents = integer(input.taxCents ?? 0, 'tax cents', 0, project.priceCents)
  // These are included in the agreed project price. A document can describe
  // that quote, never silently change what was agreed or collect new money.
  const subtotalCents = project.priceCents + discountCents - taxCents
  const raw = input.items ?? [{ label: project.title, amountCents: subtotalCents }]
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 20, 'Use 1 to 20 line items.')
  const items = raw.map(i => ({
    label: text(i?.label, 120), amountCents: integer(i.amountCents, 'item cents', 1, 200000000),
  }))
  check(sum(items, 'amountCents') === subtotalCents, 'Items less discount plus tax must equal the quote.')
  const tipCents = sum(payments, 'tipCents')
  const totalCents = project.priceCents + tipCents
  const applied = transactions.filter(t => t.session && (t.kind === 'session' || t.kind === 'correction'))
  return {
    kind: input.kind, project: project.project, title: project.title, artist: project.artist, client: project.client,
    issuer: text(input.issuer || artist?.name, 80), location: text(artist?.location, 100, true),
    customer: client?.name || 'Collector', memo: text(input.memo, 240, true),
    sessions, payments, items, subtotalCents, discountCents, taxCents, tipCents, totalCents, paidCents,
    dueCents: project.balanceCents, creditCents: Math.max(0, paidCents - totalCents),
    outstandingCents: project.outstandingCents, depositAppliedCents: sum(transactions, 'depositAppliedCents'),
    bankAppliedCents: sum(applied, 'bankAppliedCents'), usedMinutes: -sum(applied, 'minutes') || 0,
    ledgerVersion: `${transactions.length}:${transactions.at(-1)?.id || ''}`,
  }
}

function issue(s, me, a) {
  check(me.role === 'artist' && s.projects.some(p => p.id === a.id && p.artist === me.id),
    'Only the project artist can issue documents.')
  const key = commercialKey(a)
  const request = JSON.stringify([a.id, a.kind, a.ledgerVersion, a.totalCents, a.discountCents, a.taxCents, a.items])
  const prior = key && s.billingDocuments?.find(d => d.artist === me.id && d.requestId === key)
  check(!prior || sameRequest(prior.request, request), 'Request ID already used with different details.')
  if (prior) return { id: prior.id, message: `${prior.number} saved to the project.` }
  const draft = documentDraft(financeReport(s, me, { project: a.id }), s.users, a)
  check(draft.ledgerVersion === a.ledgerVersion && draft.totalCents === a.totalCents,
    'Project payments or pricing changed. Review a new preview.')
  const id = uid()
  const number = `${draft.kind === 'receipt' ? 'RC' : 'IN'}-${id.slice(0, 8).toUpperCase()}`
  ;(s.billingDocuments ??= []).push({ ...draft, id, number, created: now(), requestId: key, request })
  return { id, message: `${number} saved to the project.` }
}

function transactionsFor(s) {
  return artist => {
    const account = s.users.find(u => u.id === artist && u.role === 'artist')
    return account ? financeReport(s, account).transactions : []
  }
}

export function actCommercial(s, me, a) {
  switch (a.type) {
    case 'commercial.document':
      return issue(s, me, a)
    case 'commercial.category':
    case 'commercial.expense':
    case 'commercial.stop':
      return actExpense(s, me, a)
    case 'commercial.agreement':
    case 'commercial.grant':
    case 'commercial.settle':
      return actStudio(s, me, a, transactionsFor(s))
    default:
      throw Error('Unknown finance action.')
  }
}

export function viewCommercial(s, me) {
  const raw = (s.billingDocuments || []).filter(d =>
    (me.role === 'artist' && d.artist === me.id) || (me.role === 'collector' && d.client === me.id))
  const finance = ['artist', 'collector'].includes(me.role) ? financeReport(s, me) : null
  const documents = finance ? raw.map(d => enrichDocument(d, finance)) : raw
  const billing = finance ? billingMap(finance, [...new Set(raw.map(d => d.project))]) : {}
  return { commercial: { ...viewExpenses(s, me), ...viewStudio(s, me, transactionsFor(s)), documents, billing } }
}
