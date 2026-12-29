import { apply, balances, flows, newAccount, sumInto, terms, zero } from './finance/account.mjs'
import { publicLedger } from './finance/ledger.mjs'
import { check, prorate } from './finance/money.mjs'
import { financePeriod } from './finance/period.mjs'
import { commercialReport } from './finance/studio.mjs'

export { formatCents, toCents, prorate } from './finance/money.mjs'
export { financePeriod }
export {
  actFinance, checkoutSession, findTransaction, finishProject, migrateFinance,
  postTransaction, previewSession, projectFinance, publicLedger,
} from './finance/ledger.mjs'

const stocks = [
  'priceCents', 'paidCents', 'balanceCents', 'outstandingCents', 'depositDueCents',
  'bankMinutes', 'bankCents', 'bankCapacityCents', 'depositCents', 'obligationCents', 'paymentHeldCents', 'futureCents',
]

function projectMeta(p) {
  return {
    ...terms(p), id: p.id, title: p.title, status: p.status, created: p.created,
    accepted: p.timeline?.find((e) => e.title === 'Consultation accepted')?.created,
    closed: p.timeline?.find((e) => ['Project cancelled', 'Consultation declined'].includes(e.title))?.created,
  }
}

function scheduled(p) {
  return (p.appointments || []).filter((b) => b.status === 'scheduled').map((b) => ({
    ...terms(p), id: b.id, appointment: b.id, start: b.start, minutes: b.minutes,
    kind: b.kind || 'tattoo', chargeCents: b.chargeCents ?? b.priceCents,
  }))
}

export function financeReport(s, me, filters = {}, commercial) {
  const mine = (s.projects || []).filter((p) => me.role === 'artist' ? p.artist === me.id :
    me.role === 'collector' && p.collector === me.id)
  const data = {
    projects: mine.map(projectMeta),
    transactions: mine.flatMap((p) => publicLedger(p, me.role === 'artist')),
    bookings: mine.flatMap(scheduled),
  }
  return filterFinance(data, filters, commercial)
}

export function viewFinance(s, me) {
  return ['artist', 'collector'].includes(me.role) ? { finance: financeReport(s, me) } : {}
}

function scoped(row, filters) {
  return ['project', 'client', 'artist', 'studio', 'service'].every((key) => !filters[key] || row[key] === filters[key])
}

function projectedBookings(data, projects, from, to, now) {
  const future = new Map(projects.map((p) => [p.project, p.futureCents]))
  const bookings = []
  for (const b of [...data].sort((a, b) => a.start.localeCompare(b.start))) {
    if (!future.has(b.project) || Date.parse(b.start) >= to) continue
    const remaining = future.get(b.project)
    const estimate = b.chargeCents ?? (b.kind === 'consult' ? 0 : prorate(b.rateCents, b.minutes, 60))
    const scheduledCents = Math.min(estimate, remaining)
    const upcomingMinutes = Date.parse(b.start) >= now ? b.minutes : 0
    if (upcomingMinutes) future.set(b.project, remaining - scheduledCents)
    if (Date.parse(b.start) >= from) bookings.push({ ...b, scheduledCents, upcomingMinutes })
  }
  return bookings
}

// Period flows count only lines in [from, to). Balances and remaining lots
// include the opening position as well. A prior purchase can fund work in a
// later period without adding another payment in that period.
export function filterFinance(data = {}, filters = {}, commercial = {}) {
  const from = filters.from ? Date.parse(filters.from) : -Infinity
  const to = filters.to ? Date.parse(filters.to) : Infinity
  check(from < to, 'Choose a valid date range.')
  const now = new Date(filters.now ?? Date.now()).getTime()
  const totals = zero([...flows, ...stocks, 'scheduledCents', 'bookedMinutes', 'upcomingMinutes'])
  const transactions = []
  const lots = []
  const projects = []
  const accounts = new Map()
  for (const p of data.projects || []) {
    if (!scoped(p, filters) || Date.parse(p.created) >= to) continue
    accounts.set(p.project, { meta: p, account: newAccount(), period: zero(flows) })
  }
  for (const row of data.transactions || []) {
    const group = accounts.get(row.project)
    const time = Date.parse(row.created)
    if (!group || time >= to) continue
    apply(group.account, row)
    if (time < from) continue
    transactions.push(row)
    sumInto(group.period, row, flows)
    sumInto(totals, row, flows)
  }
  for (const { meta, account, period } of accounts.values()) {
    const p = { ...meta }
    if (to !== Infinity) {
      const entries = [...account.entries.values()]
      const last = entries.at(-1)
      if (last) {
        p.rateCents = last.projectRateCents ?? meta.rateCents
        p.priceCents = last.priceCents
        p.requiredDepositCents = last.requiredDepositCents
      }
      if ((p.status === 'completed' && !entries.some((r) => r.kind === 'completion')) || Date.parse(p.closed) >= to)
        p.status = 'active'
      if (Date.parse(p.accepted) >= to) {
        p.status = 'requested'
        p.priceCents = p.requiredDepositCents = 0
      }
    }
    const project = { ...p, ...balances(p, account), ...period }
    sumInto(totals, project, stocks)
    projects.push(project)
    lots.push(...account.lots.values())
  }
  const bookings = projectedBookings(data.bookings || [], projects, from, to, now)
  for (const b of bookings) {
    totals.bookedMinutes += b.minutes
    totals.upcomingMinutes += b.upcomingMinutes
    totals.scheduledCents += b.scheduledCents
  }
  const { commissionCents = 0, rentCents = 0, expenseCents = 0, shares = [], expenses = [] } = commercial
  const operatingProfitCents = totals.earnedCents - totals.feeCents - commissionCents - rentCents - expenseCents
  const average = (factor, count) => count > 0 ?
    Math.sign(totals.earnedCents) * prorate(Math.abs(totals.earnedCents), factor, count) : 0
  Object.assign(totals, {
    commissionCents, rentCents, expenseCents, operatingProfitCents,
    takeHomeCents: operatingProfitCents + totals.tipCents,
    averageSessionCents: average(1, totals.sessions),
    effectiveHourlyCents: average(60, totals.billableMinutes),
  })
  const sessions = transactions.filter((r) => r.session)
  return { projects, bookings, transactions, sessions, lots, shares, expenses, totals }
}

export function financeAnalytics(data, commercial, filters = {}) {
  const range = financePeriod(filters.period || (filters.from ? 'custom' : 'month'), filters)
  const report = ({ from, to }) => {
    const selected = { ...filters, from, to }
    return filterFinance(data, selected, commercialReport(commercial, selected))
  }
  return { current: report(range), previous: report(range.previous), range }
}
