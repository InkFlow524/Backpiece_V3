import { now, text, uid } from '../common.mjs'
import { instants, localTime, shift, validDate } from '../scheduling/time.mjs'
import { commercialKey, sameRequest } from './idempotency.mjs'
import { check, integer } from './money.mjs'

const categories = [
  'Needles & cartridges', 'Ink', 'Gloves & disposables', 'Sanitation', 'Machines & equipment',
  'Furniture', 'Studio rent', 'Booth rent', 'Studio commissions', 'Insurance', 'Licensing',
  'Ads', 'Software', 'Education', 'Travel', 'Conventions', 'Guest appearances', 'Processing fees', 'Other',
]

export const businessZone = 'America/Denver'
export const today = () => localTime(now(), businessZone).date
export function businessDate(value) {
  check(validDate(value) && value >= '2000-01-01' && value <= today(), 'Choose a valid date through today.')
  return value
}

export function startOfDay(date) {
  return new Date(instants(date, '00:00', businessZone)[0]).toISOString()
}

// Recompute from the original anchor (Jan 31 → Feb 28 → Mar 31), not the short month.
export function occurrence(anchor, cadence, index) {
  if (!index) return anchor
  if (cadence === 'weekly') return shift(anchor, 7 * index)
  const [year, month, day] = anchor.split('-').map(Number)
  const m = month - 1 + index * (cadence === 'yearly' ? 12 : 1)
  const last = new Date(Date.UTC(year, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, m, Math.min(day, last))).toISOString().slice(0, 10)
}

function categoryNames(s, me) {
  return [...categories, ...(s.expenseCategories || []).filter(c => c.owner === me.id).map(c => c.name)]
}

export function actExpense(s, me, a) {
  check(['artist', 'studio'].includes(me.role), 'Only businesses can manage expenses.')
  const names = categoryNames(s, me)
  if (a.type === 'commercial.category') {
    const name = text(a.name, 48)
    check(!names.some(n => n.toLowerCase() === name.toLowerCase()), 'That category already exists.')
    const item = { id: uid(), owner: me.id, name }
    ;(s.expenseCategories ??= []).push(item)
    return { id: item.id, message: 'Category added.' }
  }
  if (a.type === 'commercial.stop') {
    const item = s.expenses?.find(e => e.id === a.id && e.owner === me.id)
    check(item && item.cadence !== 'once' && !item.ended, 'Recurring expense unavailable.')
    item.ended = today()
    return { message: 'Future repeats stopped. Past entries kept.' }
  }
  check(a.type === 'commercial.expense', 'Unknown expense action.')
  check(names.includes(a.category), 'Choose an expense category.')
  const cadence = a.cadence ?? 'once'
  check(['once', 'weekly', 'monthly', 'yearly'].includes(cadence), 'Choose a repeat interval.')
  const project = a.project && s.projects.find(p => p.artist === me.id && p.id === a.project)
  check(!a.project || (me.role === 'artist' && project), 'Choose one of your projects.')
  check(!a.receipt || s.uploads?.some(u => u.owner === me.id && u.src === a.receipt && u.purpose === 'receipt'),
    'Upload a private receipt photo you own.')
  const key = commercialKey(a)
  const request = JSON.stringify([
    a.vendor, a.category, a.amountCents, a.date, a.cadence, a.project || '', a.receipt || '', a.note || '',
  ])
  const prior = key && s.expenses?.find(e => e.owner === me.id && e.requestId === key)
  check(!prior || sameRequest(prior.request, request), 'Request ID already used with different details.')
  if (prior) return { id: prior.id, message: 'Expense recorded.' }
  const item = {
    id: uid(), owner: me.id, created: now(), date: businessDate(a.date), cadence, requestId: key,
    request,
    category: a.category, vendor: text(a.vendor, 100), amountCents: integer(a.amountCents, 'cents', 1, 100000000),
    receipt: a.receipt || '', note: text(a.note, 500, true),
    artist: me.role === 'artist' ? me.id : '', studio: me.role === 'studio' ? me.id : project?.studio || '',
    project: project?.id || '', client: project?.collector || '', service: project ? (project.kind || 'consult') : '',
  }
  ;(s.expenses ??= []).push(item)
  return { id: item.id, message: 'Expense recorded.' }
}

export function viewExpenses(s, me) {
  if (!['artist', 'studio'].includes(me.role)) return {}
  const expenses = []
  const through = today()
  for (const e of s.expenses || []) {
    if (e.owner !== me.id) continue
    const end = e.ended || through
    for (let i = 0; ; i++) {
      const date = occurrence(e.date, e.cadence, i)
      if (date > end) break
      expenses.push({
        ...e, id: i ? `${e.id}:${date}` : e.id, series: e.id, date, created: startOfDay(date),
        receipt: i ? '' : e.receipt,
      })
      if (e.cadence === 'once') break
    }
  }
  expenses.sort((a, b) => b.created.localeCompare(a.created))
  return { expenses, categories: categoryNames(s, me) }
}
