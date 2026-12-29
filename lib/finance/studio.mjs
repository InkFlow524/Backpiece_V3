import { now, uid } from '../common.mjs'
import { localTime } from '../scheduling/time.mjs'
import { businessDate, businessZone, occurrence, startOfDay, today } from './expenses.mjs'
import { commercialKey, sameRequest } from './idempotency.mjs'
import { check, integer, prorate } from './money.mjs'

const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0)

// Both dashboards consume the same scoped flows. Settlement is a transfer of an
// existing liability, not another expense, sale, or deduction from take-home.
export function commercialReport(data = {}, filters = {}) {
  const from = filters.from ? Date.parse(filters.from) : -Infinity
  const to = filters.to ? Date.parse(filters.to) : Infinity
  check(from < to, 'Choose a valid date range.')
  const inside = row => Date.parse(row.created) >= from && Date.parse(row.created) < to &&
    (!filters.project || row.project === filters.project) &&
    (!filters.client || row.client === filters.client) && (!filters.artist || row.artist === filters.artist) &&
    (!filters.service || row.service === filters.service) &&
    (!filters.studio || row.studio === filters.studio) && (!filters.agreement || row.agreement === filters.agreement)
  const expenses = (data.expenses || []).filter(inside)
  const shares = (data.shares || []).filter(inside)
  const settlements = (data.settlements || []).filter(inside)
  const documents = (data.documents || []).filter(inside)
  const commissionCents = sum(shares, 'commissionCents')
  const rentCents = sum(shares, 'rentCents')
  const settledCents = sum(settlements, 'amountCents')
  const studioCents = commissionCents + rentCents
  return {
    expenses, shares, settlements, documents, commissionCents, rentCents, studioCents, settledCents,
    expenseCents: sum(expenses, 'amountCents'), deductionCents: studioCents, dueCents: studioCents - settledCents,
  }
}

function member(s, studio, artist) {
  return s.studios?.find(st => st.id === studio)?.members.find(m => m.artist === artist)
}

function versions(s, artist) {
  return (s.studioAgreements || []).filter(t => t.artist === artist).sort((a, b) => a.version - b.version)
}

function saveAgreement(s, me, a) {
  const previous = versions(s, me.id).at(-1)
  check((a.previous || '') === (previous?.id || ''), 'Terms have changed. Review the latest version.')
  const { model } = a
  check(['independent', 'booth', 'percentage', 'hybrid'].includes(model), 'Choose an arrangement.')
  const studio = model === 'independent' ? '' : a.studio
  check(model === 'independent' || member(s, studio, me.id), 'Choose a studio on your roster.')
  const rent = ['hybrid', 'booth'].includes(model)
  const commission = ['hybrid', 'percentage'].includes(model)
  for (const key of ['tips', 'refunds', 'deposits', 'prepaid']) {
    check(a[key] === undefined || typeof a[key] === 'boolean', 'Choose a valid commission policy.')
  }
  const cadence = rent ? a.cadence : 'monthly'
  check(['weekly', 'monthly'].includes(cadence), 'Choose weekly or monthly rent.')
  const created = now()
  const effective = previous || !a.date ? created : startOfDay(businessDate(a.date))
  // An amendment can share a clock tick with the last checkout. Preserve the
  // ordering of operations without exposing ledger identifiers to the studio.
  const priorEntries = previous ? (s.projects || []).filter(p => p.artist === me.id)
    .flatMap(p => p.ledger.filter(e => e.created === effective).map(e => e.id)) : []
  const anchor = previous?.rentCents && previous.studio === studio && previous.cadence === cadence
    ? previous.anchor : localTime(effective, businessZone).date
  const term = {
    id: uid(), artist: me.id, studio, model, created, effective, anchor, cadence, priorEntries,
    version: (previous?.version || 0) + 1,
    rentCents: rent ? integer(a.rentCents, 'rent cents', 1, 100000000) : 0,
    basisPoints: commission ? integer(a.basisPoints, 'basis points', 1, 10000) : 0,
    tips: commission && a.tips === true, refunds: a.refunds !== false,
    deposits: a.deposits !== false, prepaid: a.prepaid !== false,
  }
  ;(s.studioAgreements ??= []).push(term)
  return { id: term.id, message: 'Terms saved privately.' }
}

function grant(s, term, enabled) {
  check(term.studio && typeof enabled === 'boolean', 'Choose a studio agreement and permission.')
  const person = member(s, term.studio, term.artist)
  check(!enabled || person, 'Only active studio members can share.')
  // A new roster membership must not resurrect a previous permission.
  if (enabled) person.financeMembership ??= uid()
  ;(s.studioGrants ??= []).push({
    id: uid(), agreement: term.id, created: now(), membership: enabled ? person.financeMembership : '',
  })
  return { message: enabled ? 'Shared this version’s studio totals.' : 'Sharing stopped.' }
}

function isShared(s, term) {
  const permission = s.studioGrants?.findLast(g => g.agreement === term.id)
  return !!permission?.membership && permission.membership === member(s, term.studio, term.artist)?.financeMembership
}

function share(term, created, key, commissionCents, rentCents, extra = {}) {
  return {
    id: `${term.id}:${key}`, artist: term.artist, studio: term.studio, agreement: term.id, created,
    commissionCents, rentCents, amountCents: commissionCents + rentCents, ...extra,
  }
}

function rentShares(term, end, until) {
  const rows = []
  if (!term.rentCents) return rows
  for (let i = 0; ; i++) {
    const date = occurrence(term.anchor, term.cadence, i)
    if (date > until) break
    const created = startOfDay(date)
    if (created >= end) break
    if (created < term.effective && (i || term.continuing)) continue
    rows.push(share(term, created < term.effective ? term.effective : created, date, 0, term.rentCents))
  }
  return rows
}

// Held cash has no earned value. Debit only the service once, at redemption or
// completion. Round cumulative project commission so splitting work into
// sessions (or reversing one of them) cannot create or lose pennies.
function commissionShares(terms, entries) {
  const rows = []
  const sources = new Map(entries.map(t => [t.id, t]))
  const running = new Map()
  for (const entry of [...entries].sort((a, b) => a.created.localeCompare(b.created))) {
    const original = sources.get(entry.reverses || entry.refundOf)
    const source = sources.get(original?.refundOf) || original || entry
    const term = terms.findLast(t => t.effective < source.created ||
      (t.effective === source.created && !t.priorEntries?.includes(source.id)))
    if (!term?.basisPoints || (entry.studio && entry.studio !== term.studio)) continue
    const refund = entry.kind === 'refund' || original?.kind === 'refund'
    if (refund && !term.refunds) continue
    const key = `${term.id}:${entry.project}`
    const before = running.get(key) || 0
    // The ledger keeps earned work intact on a cash refund (receivable
    // reopens). Only the refunded service payment affects the split; a refund
    // of held deposits or unused time never reduces earned commission.
    const returned = refund && !entry.earnedCents ? Math.max(-before, entry.paymentCents) : 0
    const baseCents = entry.earnedCents + returned + (term.tips ? entry.tipCents : 0)
      - (term.deposits ? 0 : entry.depositAppliedCents || 0)
      - (term.prepaid ? 0 : entry.bankAppliedCents || 0)
    if (!baseCents) continue
    const amount = cents => Math.sign(cents) * prorate(Math.abs(cents), term.basisPoints, 10000)
    const commission = amount(before + baseCents) - amount(before)
    running.set(key, before + baseCents)
    if (!commission) continue
    rows.push(share(term, entry.created, entry.id, commission, 0, {
      project: entry.project, client: entry.client, service: entry.service, transaction: entry.id, baseCents,
    }))
  }
  return rows
}

export function viewStudio(s, me, transactionsFor) {
  if (!['artist', 'studio'].includes(me.role)) return {}
  const owner = me.role === 'studio'
  const artists = owner ? new Set((s.studioAgreements || []).filter(t => t.studio === me.id && isShared(s, t))
    .map(t => t.artist)) : [me.id]
  const agreements = []
  const shares = []
  const through = today()
  for (const artist of artists) {
    const terms = versions(s, artist)
    const visible = new Set()
    for (const [i, term] of terms.entries()) {
      const shared = isShared(s, term)
      if (owner && !(term.studio === me.id && shared)) continue
      visible.add(term.id)
      const end = terms[i + 1]?.effective || ''
      const { priorEntries, ...details } = term
      agreements.push({ ...details, end, shared })
      const continuing = i > 0 && terms[i - 1].anchor === term.anchor && terms[i - 1].studio === term.studio &&
        terms[i - 1].cadence === term.cadence && !!terms[i - 1].rentCents
      shares.push(...rentShares({ ...term, continuing }, end || '9999', through))
    }
    if (!terms.some(t => visible.has(t.id) && t.basisPoints)) continue
    const daily = new Map()
    for (const row of commissionShares(terms, transactionsFor(artist))) {
      if (!visible.has(row.agreement)) continue
      if (!owner) {
        shares.push(row)
        continue
      }
      // Never project an artist's ledger, clientele, payment methods or project IDs.
      const day = localTime(row.created, businessZone).date
      const key = `${row.agreement}:${day}`
      const group = daily.get(key) || share({ ...row, id: row.agreement }, startOfDay(day), `commission:${day}`, 0, 0)
      group.commissionCents += row.commissionCents
      group.amountCents += row.amountCents
      daily.set(key, group)
    }
    shares.push(...daily.values())
  }
  const ids = new Set(agreements.map(t => t.id))
  const settlements = (s.studioSettlements || []).filter(r => ids.has(r.agreement))
  return { agreements, shares, settlements }
}

export function actStudio(s, me, a, transactionsFor) {
  check(me.role === 'artist', 'Only artists can manage their agreement and settlements.')
  if (a.type === 'commercial.agreement') return saveAgreement(s, me, a)
  const term = versions(s, me.id).find(t => t.id === a.agreement)
  check(term?.studio, 'Choose one of your studio agreements.')
  if (a.type === 'commercial.grant') return grant(s, term, a.enabled)
  check(a.type === 'commercial.settle', 'Unknown studio action.')
  check(['cash', 'card', 'transfer', 'other'].includes(a.method), 'Choose a payment method.')
  check(Number.isInteger(a.expectedCents) && a.expectedCents !== 0, 'Settlement amount due is zero.')
  const absDue = Math.abs(a.expectedCents)
  const amountCents = Math.sign(a.expectedCents) * integer(a.amountCents, 'settlement cents', 1, absDue)
  check(amountCents !== 0, 'Settlement amount is zero.')
  const key = commercialKey(a)
  const request = JSON.stringify([term.id, a.expectedCents, amountCents, a.method])
  const prior = key && s.studioSettlements?.find(r => r.artist === me.id && r.requestId === key)
  if (prior) {
    check(sameRequest(prior.request, request), 'Request ID already used with different details.')
    return { id: prior.id, message: 'Settlement recorded. No money moved.' }
  }
  const { dueCents } = commercialReport(viewStudio(s, me, transactionsFor), { agreement: term.id })
  check(a.expectedCents === dueCents, 'The amount due changed. Please review it again.')
  const row = {
    id: uid(), agreement: term.id, artist: me.id, studio: term.studio, created: now(), requestId: key, request,
    amountCents, method: a.method, openingCents: dueCents,
    artistName: me.name, studioName: s.users.find(u => u.id === term.studio)?.name,
  }
  ;(s.studioSettlements ??= []).push(row)
  return { id: row.id, message: 'Settlement recorded. No money moved.' }
}
