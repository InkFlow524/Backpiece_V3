import { applyLots } from './lots.mjs'
import { integer, toCents } from './money.mjs'

// Each event is a signed change. These fields, not headline balances on the
// project, are what both the write guards and the reports reconcile.
export const flows = [
  'cashCents', 'earnedCents', 'grossSalesCents', 'tipCents', 'paymentCents',
  'depositReceivedCents', 'depositAppliedCents', 'bankPurchasedCents', 'bankAppliedCents',
  'bankTransferredCents', 'refundCents', 'feeCents', 'billableMinutes', 'sessions',
]
export const deltas = [...flows, 'minutes', 'bankCents', 'depositCents', 'paidCents']
export const zero = (keys) => Object.fromEntries(keys.map((key) => [key, 0]))
export function sumInto(target, source, keys) {
  for (const key of keys)
    target[key] = integer(target[key] + source[key], key, Number.MIN_SAFE_INTEGER)
}

export function terms(p) {
  return {
    project: p.id, artist: p.artist, client: p.collector, studio: p.studio || '',
    service: p.kind || 'consult', currency: 'USD',
    priceCents: integer(p.priceCents ?? toCents(p.price ?? 0), 'price cents'),
    rateCents: integer(p.rateCents ?? toCents(p.rate ?? 0), 'rate cents'),
    requiredDepositCents: integer(p.depositCents ?? toCents(p.deposit ?? 0), 'deposit cents'),
  }
}

export function newAccount() {
  return { ...zero(deltas), lots: new Map(), entries: new Map() }
}

export function apply(account, line) {
  applyLots(account.lots, line)
  sumInto(account, line, deltas)
  account.entries.set(line.id, line)
}

export function balances(meta, a) {
  // A paid deposit is not ordinary settlement until applied. A prepaid
  // purchase counts toward the quote once; redemption never takes cash.
  const settled = a.paymentCents + a.bankTransferredCents + a.bankAppliedCents + a.depositAppliedCents
  const paymentHeldCents = Math.max(0, settled - a.earnedCents)
  const outstandingCents = Math.max(0, a.earnedCents - settled)
  const closed = ['cancelled', 'declined', 'requested'].includes(meta.status)
  const balanceCents = closed ? outstandingCents : Math.max(0, meta.priceCents - a.paidCents)
  const futureCents = closed ? 0 : Math.max(0, meta.priceCents - a.earnedCents)
  return {
    paidCents: a.paidCents,
    bankMinutes: a.minutes,
    bankCents: a.bankCents,
    depositCents: a.depositCents,
    paymentHeldCents,
    outstandingCents,
    obligationCents: a.bankCents + a.depositCents + paymentHeldCents,
    balanceCents,
    depositDueCents: closed || meta.status === 'completed' ? 0 :
      Math.min(balanceCents, Math.max(0, meta.requiredDepositCents - a.depositCents - a.depositAppliedCents)),
    futureCents,
    bankCapacityCents: Math.max(0, Math.min(balanceCents, futureCents - a.bankCents)),
  }
}
