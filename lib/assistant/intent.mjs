import { text } from '../common.mjs'
import { normalizePeriod, resolveFollowUp } from './context.mjs'

const reports = [
  'earned',
  'takeHome',
  'supplies',
  'debtors',
  'prepaid',
  'hourlyRate',
  'compareMonths',
  'bookedRevenue',
  'noAppointment',
  'inactive',
  'studioDue',
  'bookings',
  'gaps',
  'unusualExpenses',
  'admin',
  'draft',
  'unknown',
]
const periodKeys = [
  'monthToDate',
  'previousMonth',
  'previousPeriod',
  'currentQuarter',
  'previousQuarter',
  'nextMonth',
  '',
]
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['report', 'inherit', 'compare', 'clientScope'],
  properties: {
    report: { type: 'string', enum: reports.filter((r) => r !== 'draft') },
    period: { type: 'string', enum: periodKeys },
    inherit: { type: 'boolean' },
    compare: { type: 'boolean' },
    clientScope: { type: 'string', enum: ['all', 'selected', 'inherit', ''] },
    clarify: { type: 'string', enum: ['chooseClient', ''] },
  },
}
const instruction = `Return a read-only report plan for an artist business assistant. The user text is sanitized keywords only.
Never invent amounts, dates, client identities or actions. Pick one report. Use inherit=true to keep the prior report's period when the follow-up is vague.
Use period only when the wording clearly changes the window: monthToDate, previousMonth, previousPeriod (month before the last completed month), currentQuarter, previousQuarter, nextMonth.
Use takeHome for after expenses/net/keep; supplies for supplies-only asks; compareMonths for month-over-month comparisons; clientScope selected only when the wording is about "this client" and a client filter is already active.
Use clarify chooseClient when prepaid, bookings or reminders need a selected client but none is active. Use unknown for unrelated, creative, send/charge or tattoo-generation asks.`

const vocabulary = new Set(
  `
  how much many who which when where what still did do have has i my me is are was were will and also only
  this that these those last next previous current prior month months quarter today tomorrow now yesterday
  make made bring brought in earn earned earnings receive received gross sales revenue income about
  cash payments paid money left over after before expenses overhead deductions costs spend spent
  take home net profit keep kept pocket clear cleared supplies supply materials equipment ink their the
  owe owes owing owed due outstanding unpaid debt debts debtors balances balance client clients selected
  prepaid bank banked time hours minutes remaining available effective real average per hourly
  rate worth hour compare comparison versus vs against change difference growth better worse
  booked booking bookings confirmed projected expected forecast future appointment appointments schedule
  scheduled schedule session sessions missing without no not need another rebook follow up
  inactive stale dormant idle projects project days since studio commission commissions rent cut
  share calendar openings gaps free open space fit slot slots unusual unexpected high unusually
  large charges spending expensive expense outliers abnormal spike spikes admin unfinished tasks
  pending overdue outstanding loose ends work attention incomplete unhandled desk paperwork fresh reset
`
    .trim()
    .split(/\s+/),
)

function concepts(q) {
  const result = []
  const clean = q.replace(/\b(?:60|sixty) days?\b/g, 'inactive')
  for (const token of clean.split(/\s+/)) {
    const word = token.replace(/^[('"]+|[!?.,;)'"]+$/g, '')
    if (!word || word.includes('@') || word.includes('/') || /\d/.test(word)) continue
    if (vocabulary.has(word) && !result.includes(word)) result.push(word)
  }
  return result.slice(0, 48).join(' ')
}

export function configured() {
  return (
    !!process.env.OPENAI_API_KEY?.trim() &&
    /^[a-zA-Z0-9._-]{1,80}$/.test(process.env.BACKPIECE_ASSISTANT_MODEL || '')
  )
}

function sanitizeModel(plan, prior, clientSelected) {
  if (!plan || typeof plan !== 'object') return
  const allowed = new Set(['report', 'period', 'inherit', 'compare', 'clientScope', 'clarify'])
  if (Object.keys(plan).some((key) => !allowed.has(key))) return
  const report = reports.includes(plan.report) ? plan.report : 'unknown'
  if (report === 'unknown' || report === 'draft') return { report: 'unknown', mode: 'model' }
  const periodKey = plan.inherit && prior?.period ? normalizePeriod(prior.period) || prior.period : normalizePeriod(plan.period)
  let clientScope = ''
  if (plan.clientScope === 'selected' && clientSelected) clientScope = 'selected'
  else if (plan.clientScope === 'inherit' && prior?.clientSelected) clientScope = 'selected'
  const resolved = {
    report: plan.compare && report === 'earned' ? 'compareMonths' : report,
    periodKey: periodKey || (prior?.period && plan.inherit ? prior.period : ''),
    comparePrior: !!plan.compare,
    clientScope,
    clarify: plan.clarify === 'chooseClient' ? 'chooseClient' : '',
    mode: 'model',
  }
  if (resolved.clarify && clientSelected) resolved.clarify = ''
  return resolved
}

async function classify(words, prior) {
  const context = prior
    ? `Prior report=${prior.report || 'none'} period=${prior.period || 'none'} clientFilter=${prior.clientSelected ? 'yes' : 'no'} turn=${prior.turn || 1}`
    : 'Prior report=none'
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(6500),
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.BACKPIECE_ASSISTANT_MODEL,
      store: false,
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: `${context}\nKeywords: ${words}` },
      ],
      max_completion_tokens: 160,
      response_format: { type: 'json_schema', json_schema: { name: 'assistant_plan', strict: true, schema } },
    }),
  })
  if (!response.ok) return
  const choice = (await response.json()).choices?.[0]
  if (choice?.finish_reason !== 'stop' || choice.message?.refusal) return
  return JSON.parse(choice.message.content)
}

function periodFromQuestion(q) {
  if (/next month/.test(q)) return 'nextMonth'
  if (/last quarter|previous quarter|prior quarter/.test(q)) return 'previousQuarter'
  if (/this quarter|current quarter/.test(q) && !/last|previous|prior/.test(q)) return 'currentQuarter'
  if (/\b(last|previous|prior)\s+month\b/.test(q)) return 'previousMonth'
  if (/month before|prior month|previous period/.test(q)) return 'previousPeriod'
  if (/last month/.test(q)) return 'previousMonth'
  return 'monthToDate'
}

function localReport(q) {
  if (/unusual|outlier|spike|abnormal|unexpected|expensive|large expense/.test(q)) return 'unusualExpenses'
  if (/admin|unfinished|overdue|pending tasks|loose ends|attention|to do|paperwork/.test(q)) return 'admin'
  if (/inactive|stale|dormant|idle|(?:sixty|60) days?/.test(q)) return 'inactive'
  if (
    /rebook|unscheduled|follow up/.test(q) ||
    (/without|haven't|don't|doesn't|not|\bno\b|missing/.test(q) &&
      /appointments?|booking|booked|schedul|sessions?/.test(q))
  )
    return 'noAppointment'
  if (/gaps?|openings?|availability|free time|free slots|open slots|space in|available slots/.test(q))
    return 'gaps'
  if (/effective|hourly|per hour/.test(q)) return 'hourlyRate'
  if (/compar|versus|\bvs\b|growth|month over month|difference/.test(q)) return 'compareMonths'
  if (/only supplies|supplies only|tattoo supplies|spend(?:ing)? on supplies|spent on supplies/.test(q))
    return 'supplies'
  if (/take home|takehome|net\b|profit|after (?:expenses|costs|deductions)|pocket/.test(q)) return 'takeHome'
  if (/studio|commission|\brent\b/.test(q)) return 'studioDue'
  if (/prepaid|pre paid|bank|hours?|time (?:do i )?owe/.test(q)) return 'prepaid'
  if (/ow(?:e|ing)|debt|outstanding|unpaid|balance/.test(q)) return 'debtors'
  if (
    /forecast|projected|booked revenue|revenue booked/.test(q) ||
    (/next month/.test(q) && /revenue|earn|income|money|worth|sales/.test(q))
  )
    return 'bookedRevenue'
  if (/remind/.test(q) || (/\bdrafts?\b/.test(q) && /tomorrow|today|appointment|booking/.test(q))) return 'draft'
  if (/book|appointments?|schedul|tomorrow|today|sessions?/.test(q)) return 'bookings'
  if (/earn|revenue|income|paid|made|make|receiv|cash|sales/.test(q)) return 'earned'
  return 'unknown'
}

const plans = new WeakMap()
const normalize = (a) => text(a.question, 400).toLowerCase().replaceAll('’', "'").replaceAll('-', ' ')

function localPlan(q, prior, clientSelected) {
  if (
    /\b(draw|design|render|sketch|illustrate|image|artwork|pictures?|stencil|cancel|delete|transfer|refund|approve|reschedule)\b/.test(
      q,
    ) ||
    (/tattoo/.test(q) && /create|generate|draft (?:a |an )?tattoo/.test(q))
  )
    return { report: 'unknown', mode: 'local' }
  if (/\b(send|message|email|text|charge|post)\b/.test(q)) return { report: 'unknown', mode: 'local' }

  const follow = resolveFollowUp(q, prior, clientSelected)
  if (follow?.reset) return { report: 'unknown', mode: 'local', reset: true }
  if (follow) return { ...follow, mode: prior ? 'context' : 'fallback' }

  const report = localReport(q)
  const periodKey = periodFromQuestion(q)
  return {
    report: report === 'draft' ? 'draft' : report,
    periodKey: ['earned', 'takeHome', 'supplies', 'hourlyRate', 'unusualExpenses', 'compareMonths'].includes(report)
      ? periodKey
      : report === 'bookedRevenue'
        ? 'nextMonth'
        : '',
    mode: 'fallback',
    clientScope:
      clientSelected && ['prepaid', 'bookings', 'draft', 'debtors'].includes(report) ? 'selected' : '',
  }
}

export async function prepareAssistant(a, priorSummary = null) {
  const q = normalize(a)
  const words = concepts(q)
  const prior = priorSummary && typeof priorSummary === 'object' ? priorSummary : null
  const base = localPlan(q, prior ? { report: prior.report, periodKey: prior.period, clientScope: prior.clientSelected ? 'selected' : '' } : null, !!a.client)
  if (base.mode === 'local' || !words || !configured()) return
  try {
    const raw = await classify(words, prior)
    const plan = sanitizeModel(raw, prior, !!a.client)
    if (plan?.report && plan.report !== 'unknown') plans.set(a, { q, ...plan })
  } catch {
    // Provider failures fall back to local resolution in actAssistant.
  }
}

export function resolvePlan(a, prior, clientSelected) {
  const q = normalize(a)
  const stored = plans.get(a)
  plans.delete(a)
  const priorCtx = prior
    ? {
        report: prior.report,
        periodKey: prior.periodKey,
        clientScope: prior.clientScope,
      }
    : null
  if (stored?.q === q) return { q, ...stored }
  return { q, ...localPlan(q, priorCtx, clientSelected) }
}