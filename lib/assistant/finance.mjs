import { filterFinance, financePeriod, formatCents as usd, viewFinance } from '../finance.mjs'
import { viewCommercial } from '../finance/invoices.mjs'
import { commercialReport } from '../finance/studio.mjs'
import { businessZone, startOfDay } from '../finance/expenses.mjs'
import { localTime, shift } from '../scheduling/time.mjs'

const date = (instant) => localTime(instant, businessZone).date
const hours = (minutes) =>
  `${minutes < 0 ? '−' : ''}${Math.floor(Math.abs(minutes) / 60)}h ${Math.abs(minutes) % 60}m`
const range = ({ from, to }) => `${date(from)} – ${date(Date.parse(to) - 1)}`
const period = (unit, now) =>
  financePeriod(unit, { now: new Date(now).toISOString(), timeZone: businessZone })

function filtersFor(periodKey, q, now, end) {
  const month = period('month', now)
  const quarter = period('quarter', now)
  if (periodKey === 'nextMonth') {
    const next = period('month', month.to)
    return { from: next.from, to: next.to }
  }
  if (periodKey === 'previousMonth') return month.previous
  if (periodKey === 'previousPeriod') {
    const prev = month.previous
    const span = Date.parse(prev.to) - Date.parse(prev.from)
    return { from: new Date(Date.parse(prev.from) - span).toISOString(), to: prev.from }
  }
  if (periodKey === 'currentQuarter') return { from: quarter.from, to: end }
  if (periodKey === 'previousQuarter') return quarter.previous
  if (periodKey === 'monthToDate') return { from: month.from, to: end }
  const window =
    /quarter/.test(q) && !/month/.test(q) ? quarter : month
  return /\b(last|previous|prior)\b/.test(q) ? window.previous : { from: window.from, to: end }
}

function byClient(projects, field, name, format) {
  const grouped = new Map()
  for (const p of projects) {
    if (p[field]) grouped.set(p.client, (grouped.get(p.client) || 0) + p[field])
  }
  return [...grouped].sort((a, b) => b[1] - a[1]).map(([id, value]) => [name(id), format(value)])
}

function supplies(expenses) {
  const categories = new Map()
  for (const e of expenses) {
    if (/^(needles & cartridges|ink|gloves & disposables|sanitation|(?:tattoo )?supplies)$/i.test(e.category))
      categories.set(e.category, (categories.get(e.category) || 0) + e.amountCents)
  }
  return {
    route: 'finance/expenses',
    source: 'Expenses',
    answer: `${usd([...categories.values()].reduce((n, value) => n + value, 0))} spent on supplies`,
    details: [...categories].map(([category, cents]) => [category, usd(cents)]),
    explanation:
      'Includes needles, cartridges, ink, gloves, disposables, sanitation and supplies categories. Excludes equipment.',
  }
}

function unusual(expenses, commercial, from) {
  const start = startOfDay(shift(date(from), -90))
  const prior = commercialReport(commercial, { from: start, to: from })
    .expenses.map((e) => e.amountCents)
    .sort((a, b) => a - b)
  const base = { route: 'finance/expenses', source: 'Expenses' }
  if (prior.length < 3)
    return {
      ...base,
      answer: 'Not enough history to flag outliers.',
      explanation: `I need at least 3 expenses in the preceding 90 days. I found ${prior.length}.`,
    }
  // Twice the median in cents is exact even for an even-sized sample.
  const limit = prior[Math.floor((prior.length - 1) / 2)] + prior[Math.floor(prior.length / 2)]
  const flagged = expenses.filter((e) => e.amountCents > limit).sort((a, b) => b.amountCents - a.amountCents)
  return {
    ...base,
    answer: `${flagged.length} unusually large expense${flagged.length === 1 ? '' : 's'}`,
    explanation: `Above ${usd(limit)}, twice the median of ${prior.length} expenses in the preceding 90 days across all categories. A flag is not proof of error.`,
    details: flagged.map((e) => [`${date(e.created)} · ${e.vendor} · ${e.category}`, usd(e.amountCents)]),
  }
}

function admin({ s, me, projects, now }, stocks) {
  const all = projects.flatMap((p) => p.appointments)
  const counts = [
    ['Project requests', projects.filter((p) => p.status === 'requested').length],
    ['Pending bookings', all.filter((a) => a.status === 'pending').length],
    [
      'Past bookings without checkout or attendance',
      all.filter((a) => a.status === 'scheduled' && Date.parse(a.start) + a.minutes * 60000 <= now).length,
    ],
    ['Projects with deposits due', stocks.filter((p) => p.depositDueCents > 0).length],
    ['Projects with unpaid work', stocks.filter((p) => p.outstandingCents > 0).length],
    [
      'Due reminders',
      (s.reminders || []).filter((r) => r.owner === me.id && Date.parse(r.due) <= now).length,
    ],
    [
      'Drafts awaiting review',
      (s.assistantHistory || [])
        .filter((r) => r.owner === me.id)
        .flatMap((r) => r.drafts || [])
        .filter((d) => d.status === 'pending').length,
    ],
  ]
  const count = counts.reduce((n, [, value]) => n + value, 0)
  return {
    route: 'workspace',
    source: 'Workspace',
    answer: count ? `${count} admin item${count === 1 ? '' : 's'} to review` : 'No unfinished admin found.',
    details: counts.filter(([, value]) => value),
    explanation:
      'Checks project requests, bookings, balances, due reminders and drafts. One project can have several items.',
  }
}

export function financeAnswer(context) {
  const { report, q, s, me, name, now, client, periodKey = '' } = context
  if (report === 'unknown') return
  const { finance } = viewFinance(s, me)
  const { commercial } = viewCommercial(s, me)
  const read = (filters) => filterFinance(finance, { ...filters, now }, commercialReport(commercial, filters))
  const end = new Date(now + 1).toISOString()
  const base = { scope: `As of ${date(now)} · ${businessZone}`, source: 'Finance', route: 'finance' }
  if (report === 'studioDue') {
    const { commissionCents, rentCents, settledCents, dueCents } = commercialReport(commercial, { to: end })
    return {
      ...base,
      source: 'Studio terms',
      route: 'finance/studio',
      answer: `${usd(Math.abs(dueCents))} ${dueCents < 0 ? 'studio credit' : 'due to studios'}`,
      details: [
        ['Commission accrued', usd(commissionCents)],
        ['Rent accrued', usd(rentCents)],
        ['Settlements', usd(settledCents)],
      ],
      explanation:
        'Net across all recorded agreements to date. Settlements apply to the combined balance, not separately to commission.',
    }
  }
  if (['admin', 'debtors', 'prepaid'].includes(report)) {
    const { projects, totals } = read({
      to: end,
      client: report === 'prepaid' || (report === 'debtors' && client) ? client : undefined,
    })
    if (report === 'admin') return { ...base, ...admin(context, projects) }
    if (report === 'prepaid')
      return {
        ...base,
        source: 'Hour Bank',
        route: 'bank',
        answer: `${hours(totals.bankMinutes)} of prepaid time owed${client ? ` to ${name(client)}` : ''}`,
        details: byClient(projects, 'bankMinutes', name, hours),
        explanation: `${usd(totals.bankCents)} remaining bank value. Deposits are separate.`,
      }
    return {
      ...base,
      answer: `${usd(totals.outstandingCents)} owed for delivered work`,
      details: byClient(projects, 'outstandingCents', name, usd),
      explanation: `Excludes future work. ${usd(totals.depositDueCents)} in deposits due separately.`,
    }
  }
  const month = period('month', now)
  if (report === 'compareMonths') {
    const current = { from: month.from, to: end }
    const a = read(current).totals
    const b = read(month.previous).totals
    const change = a.earnedCents - b.earnedCents
    return {
      ...base,
      answer: !change
        ? 'No change in earnings'
        : `${usd(Math.abs(change))} ${change > 0 ? 'more' : 'less'} earned`,
      details: [
        [range(current), usd(a.earnedCents)],
        [range(month.previous), usd(b.earnedCents)],
      ],
      explanation:
        'Service earnings this month to date compared with the full previous month, before tips and costs.',
    }
  }
  if (report === 'bookedRevenue') {
    const next = period('month', month.to)
    const { totals, bookings } = read({ from: next.from, to: next.to })
    return {
      ...base,
      scope: `${range(next)} · ${businessZone}`,
      answer: `${usd(totals.scheduledCents)} in estimated booked revenue`,
      details: bookings.map((b) => [
        `${date(b.start)} · ${name(b.client)} · ${hours(b.minutes)}`,
        usd(b.scheduledCents),
      ]),
      explanation: `Based on ${hours(totals.bookedMinutes)} of confirmed bookings. Not earned income or a guarantee of cash receipts.`,
    }
  }
  const key =
    periodKey ||
    (report === 'bookedRevenue'
      ? 'nextMonth'
      : report === 'supplies' && /quarter/.test(q) && !/month/.test(q)
        ? 'currentQuarter'
        : '')
  const filters = filtersFor(key, q, now, end)
  const summary = { ...base, scope: `${range(filters)} · ${businessZone}`, periodKey: key || 'monthToDate' }
  const { totals: t, expenses } = read(filters)
  if (report === 'supplies' || report === 'unusualExpenses') {
    return {
      ...summary,
      ...(report === 'supplies' ? supplies(expenses) : unusual(expenses, commercial, filters.from)),
    }
  }
  if (report === 'hourlyRate')
    return {
      ...summary,
      answer:
        t.billableMinutes > 0
          ? `${usd(t.effectiveHourlyCents)} per billable hour`
          : 'No positive billable time in this period.',
      details: [
        ['Earned', usd(t.earnedCents)],
        ['Billable time', hours(t.billableMinutes)],
      ],
      explanation: 'Service earnings divided by billable time. Excludes tips and expenses.',
    }
  if (report === 'takeHome')
    return {
      ...summary,
      answer: `${usd(t.takeHomeCents)} estimated take-home`,
      details: [
        ['Earned', usd(t.earnedCents)],
        ['Tips', usd(t.tipCents)],
        ['Commission', usd(t.commissionCents)],
        ['Rent', usd(t.rentCents)],
        ['Fees', usd(t.feeCents)],
        ['Expenses', usd(t.expenseCents)],
      ],
      explanation:
        'Earned services plus tips, less studio costs, fees and recorded expenses. Before income taxes.',
    }
  if (report === 'earned')
    return {
      ...summary,
      answer: `${usd(t.earnedCents)} earned from services`,
      details: [
        ['Cash received, net of refunds', usd(t.cashCents)],
        ['Tips', usd(t.tipCents)],
        ['Billable time', hours(t.billableMinutes)],
      ],
      explanation:
        'Earnings exclude tips, unapplied deposits and unused prepaid time. Cash received includes tips and prepayments.',
    }
}
