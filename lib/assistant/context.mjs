import { uid } from '../common.mjs'

export const STALE_MS = 2 * 60 * 60 * 1000
export const MAX_THREAD_TURNS = 8

const periods = [
  'monthToDate',
  'previousMonth',
  'previousPeriod',
  'currentQuarter',
  'previousQuarter',
  'nextMonth',
  'all',
]

export function priorTurn(s, me, a) {
  if (a.reset) return { prior: null, stale: false }
  const history = (s.assistantHistory || []).filter((r) => r.owner === me.id)
  const item = a.thread
    ? history.find((r) => r.thread === a.thread)
    : history.find((r) => r.thread && !r.closed)
  if (!item || item.closed) return { prior: null, stale: false }
  if (Date.parse(item.created) + STALE_MS < Date.now()) return { prior: null, stale: true }
  return { prior: item, stale: false }
}

export function sanitizedPrior(s, me, a) {
  const { prior } = priorTurn(s, me, a)
  if (!prior) return null
  return {
    report: prior.report,
    period: prior.periodKey || '',
    clientSelected: prior.clientScope === 'selected',
    turn: prior.turn || 1,
  }
}

export function openThread(s, me, a, prior) {
  if (a.reset || !prior) {
    return { thread: uid(), turn: 1, continued: false, stale: false }
  }
  if ((prior.turn || 1) >= MAX_THREAD_TURNS) {
    return { thread: uid(), turn: 1, continued: false, stale: false, capped: true }
  }
  return { thread: prior.thread, turn: (prior.turn || 1) + 1, continued: true, stale: false }
}

export function normalizePeriod(value) {
  if (periods.includes(value)) return value
  return ''
}

const templates = {
  earned: ['After expenses?', 'Compare with the month before', 'Effective hourly rate?'],
  takeHome: ['How much did I earn before expenses?', 'Only supplies this period?'],
  supplies: ['Unusual expenses too?', 'After expenses overall?'],
  compareMonths: ['After expenses this month?', 'Take-home last month?'],
  debtors: ['Prepaid time owed?', 'Who is booked tomorrow?'],
  prepaid: ['Outstanding balances?', 'Their next booking?'],
  bookings: ['Scheduling gaps?', 'Draft a reminder?'],
  bookedRevenue: ['Who is booked tomorrow?', 'Outstanding balances?'],
  studioDue: ['Take-home last month?', 'After expenses?'],
  hourlyRate: ['After expenses?', 'Compare with the month before'],
  unusualExpenses: ['Only supplies?', 'After expenses overall?'],
  admin: ['Who is booked tomorrow?', 'Outstanding balances?'],
  noAppointment: ['Who is booked tomorrow?', 'Scheduling gaps?'],
  inactive: ['Outstanding balances?', 'Prepaid time owed?'],
  gaps: ['Who is booked tomorrow?', 'Draft reminders for tomorrow?'],
  draft: ['Who is booked tomorrow?', 'Outstanding balances?'],
  unknown: ['How much did I earn last month?', 'Who is booked tomorrow?'],
}

export function suggestFollowUps(report) {
  return (templates[report] || templates.unknown).slice(0, 3)
}

export function clientFollowUps(report) {
  if (report === 'debtors' || report === 'prepaid')
    return ['Their schedule this week?', 'Draft a reminder?']
  if (report === 'bookings') return ['Their outstanding balance?', 'Prepaid time owed?']
  return []
}

function inheritPeriod(q, prior) {
  if (!prior?.periodKey) return ''
  if (/\b(this|current)\b/.test(q) && /month/.test(q)) return 'monthToDate'
  if (/\b(last|previous|prior)\b/.test(q)) {
    if (/quarter/.test(q)) return 'previousQuarter'
    if (/month before|month prior|prior month/.test(q)) return 'previousPeriod'
    return 'previousMonth'
  }
  if (/next month/.test(q)) return 'nextMonth'
  if (/quarter/.test(q) && !/last|previous|prior/.test(q)) return 'currentQuarter'
  if (/only supplies|supplies only/.test(q)) return prior.periodKey
  if (
    /^(and |what about |also )?(after expenses|take home|net|expenses)/.test(q) ||
    /compare/.test(q) ||
    /^(and |what about )?(their |the )?(schedule|booking|outstanding|balance|owed|prepaid)/.test(q)
  )
    return prior.periodKey
  return ''
}

export function resolveFollowUp(q, prior, clientSelected) {
  if (!prior?.report) return null
  const inherit = inheritPeriod(q, prior)
  const short = q.length < 80 || /^(and|what about|only|compare|their|the)\b/.test(q)
  if (!short && !inherit) return null

  if (/^new topic|start (?:over|fresh)|reset/.test(q)) return { report: 'unknown', reset: true }

  if (/only supplies|supplies only/.test(q))
    return { report: 'supplies', periodKey: inherit || prior.periodKey || 'monthToDate', inherit: true }

  if (/after expenses|take home|net\b|after costs/.test(q))
    return {
      report: 'takeHome',
      periodKey: inherit || prior.periodKey || 'monthToDate',
      inherit: true,
    }

  if (/compare|month before|prior month|versus/.test(q))
    return {
      report: prior.report === 'earned' || prior.report === 'takeHome' ? 'compareMonths' : 'earned',
      periodKey: 'monthToDate',
      comparePrior: true,
      inherit: true,
    }

  if (/^what about (earnings|revenue|income)/.test(q) || (prior.report === 'takeHome' && /before expenses|earned/.test(q)))
    return { report: 'earned', periodKey: inherit || prior.periodKey, inherit: true }

  if (clientSelected || prior.clientScope === 'selected') {
    if (/schedule|booked|booking|appointment/.test(q))
      return { report: 'bookings', periodKey: prior.periodKey || '', inherit: true, clientScope: 'selected' }
    if (/outstanding|owes?|balance|unpaid/.test(q))
      return { report: 'debtors', periodKey: '', inherit: true, clientScope: 'selected' }
    if (/prepaid|bank|hours?/.test(q))
      return { report: 'prepaid', periodKey: '', inherit: true, clientScope: 'selected' }
  }

  if (prior.report === 'earned' && /hourly|per hour|effective/.test(q))
    return { report: 'hourlyRate', periodKey: inherit || prior.periodKey, inherit: true }

  if (prior.report === 'earned' && /suppl|materials/.test(q))
    return { report: 'supplies', periodKey: inherit || prior.periodKey, inherit: true }

  if ((/how about|what about/.test(q) || /^and\b/.test(q)) && /quarter/.test(q)) {
    const periodKey = inherit || 'currentQuarter'
    const report = ['earned', 'takeHome', 'supplies', 'hourlyRate'].includes(prior.report)
      ? prior.report
      : 'earned'
    return { report, periodKey, inherit: true }
  }

  return null
}

export function clarifyFor() {
  return ''
}