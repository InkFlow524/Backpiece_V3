import { now, uid } from '../common.mjs'
import { balances, deltas, terms, zero } from './account.mjs'
import { drawLots } from './lots.mjs'
import { check, integer, prorate } from './money.mjs'

export const manualMethods = ['cash', 'card', 'transfer', 'other']
const methods = [...manualMethods, 'stripe', 'test', 'simulation', 'legacy']
const amount = (n, min = 0) => integer(n, 'amount in cents', min, 100_000_000)
const isManaged = (row) => row.reference?.startsWith('bp:') || row.method === 'stripe'

export function base(p, input) {
  const { author, kind, method = 'other', note = '', reference = '', created = now() } = input
  check(author && [p.artist, p.collector].includes(author), 'Invalid transaction author.')
  check(methods.includes(method), 'Choose a payment method.')
  check(typeof note === 'string' && note.length <= 3000, 'Enter a valid transaction note.')
  check(typeof reference === 'string' && reference.length <= 255, 'Invalid payment reference.')
  check(Number.isFinite(Date.parse(created)), 'Invalid transaction date.')
  const meta = terms(p)
  return {
    ...zero(deltas), ...meta, projectRateCents: meta.rateCents, version: 3, id: input.id || uid(), kind, author, note,
    created: new Date(created).toISOString(), method, reference,
    session: input.session || '', appointment: input.appointment || '', offer: input.offer || '',
    feeCents: amount(input.feeCents ?? 0), lotChanges: [],
  }
}

export function finalize(line) {
  line.bankCents = line.lotChanges.reduce((sum, c) => sum + c.amountCents, 0)
  line.minutes = line.lotChanges.reduce((sum, c) => sum + c.minutes, 0)
  line.amountCents = line.cashCents
  line.paidCents = line.cashCents - line.tipCents
  line.amount = line.paidCents / 100
  line.managed = Boolean(isManaged(line))
  return line
}

export function preview(p, a, fields, legacy = false) {
  const meta = terms(p)
  const { paymentHeldCents, futureCents, balanceCents, outstandingCents } = balances({ ...meta, status: 'active' }, a)
  const billableMinutes = integer(fields.minutes, 'session minutes', 1, 720)
  const used = integer(fields.used ?? 0, 'bank minutes', 0, billableMinutes)
  const lotChanges = drawLots(a.lots, used)
  const bankCents = lotChanges.reduce((sum, c) => sum - c.amountCents, 0)
  const hourly = prorate(meta.rateCents, billableMinutes - used, 60)
  // Reserve the value of any unredeemed lots for later sittings. The final
  // checkout may also settle work billed, but not paid, on an earlier visit.
  const remaining = futureCents - (a.bankCents - bankCents)
  const suggested = fields.finish ? futureCents : Math.min(remaining, bankCents + hourly)
  const chargeCents = amount(fields.chargeCents ?? Math.max(bankCents, suggested))
  check(chargeCents >= bankCents && (legacy || chargeCents <= remaining),
    'Session charge must cover the Hour Bank redemption and fit the remaining project price.')
  const priorDueCents = fields.finish ? outstandingCents : 0
  const maxDeposit = Math.min(a.depositCents, priorDueCents + chargeCents - bankCents)
  const depositAppliedCents = amount(fields.depositAppliedCents ?? maxDeposit)
  check(depositAppliedCents <= maxDeposit, 'Deposit exceeds held funds or the service charge.')
  const unpaid = priorDueCents + chargeCents - bankCents - depositAppliedCents
  const paymentAppliedCents = Math.min(paymentHeldCents, unpaid)
  const paymentCents = amount(fields.paymentCents ?? 0)
  const tipCents = amount(fields.tipCents ?? 0)
  const dueCents = unpaid - paymentAppliedCents - paymentCents
  check(dueCents >= 0 && paymentCents <= balanceCents, 'Payment exceeds the remaining balance.')
  return {
    rateCents: meta.rateCents, billableMinutes, chargeCents, used, bankCents, lotChanges,
    depositAppliedCents, paymentAppliedCents, paymentCents, tipCents, dueCents, priorDueCents,
  }
}

export function sessionEvent(line, checkout) {
  const { chargeCents, paymentCents, tipCents, depositAppliedCents, billableMinutes, lotChanges } = checkout
  return finalize({
    ...line, sessions: 1, billableMinutes, lotChanges, grossSalesCents: chargeCents, earnedCents: chargeCents,
    paymentCents, tipCents, cashCents: paymentCents + tipCents,
    depositAppliedCents, depositCents: -depositAppliedCents || 0, bankAppliedCents: checkout.bankCents,
  })
}

export function completion(line, a) {
  const earnedCents = Math.max(0, line.priceCents - a.earnedCents)
  const depositAppliedCents = Math.min(a.depositCents, earnedCents + balances(line, a).outstandingCents)
  return finalize({
    ...line, earnedCents, grossSalesCents: earnedCents, depositAppliedCents, depositCents: -depositAppliedCents || 0,
  })
}

function counterentry(line, a, input, legacy) {
  const correction = line.kind === 'correction'
  const id = correction ? input.reverses : input.refundOf
  const target = a.entries.get(id)
  check(target && !['correction', 'completion'].includes(target.kind), 'This entry cannot be reversed.')
  check(line.note.trim(), 'Enter a reason for the correction or refund.')
  check(!isManaged(target) || (!correction && line.reference.startsWith('bp:')),
    'Use the original payment processor to request a refund.')
  const entries = [...a.entries.values()]
  const reversed = new Set(entries.map((e) => e.reverses).filter(Boolean))
  const related = entries.filter((e) => e.refundOf === id && !reversed.has(e.id))
  check(!reversed.has(id) && !(correction && related.length), 'This entry was already reversed or refunded.')
  for (const key of ['session', 'appointment', 'offer', 'studio', 'service', 'priceCents', 'rateCents'])
    line[key] = target[key]
  line.originalCreated = target.created
  line.method = target.method
  if (correction) {
    line.reverses = id
    for (const key of deltas) line[key] = -target[key] || 0
    line.lotChanges = target.lotChanges.map(({ lot, minutes, amountCents }) => ({
      lot, minutes: -minutes, amountCents: -amountCents,
    }))
    // V2 allowed reversing a consumed lot if another purchase covered the
    // minutes. Preserve those historical books without permitting new ones.
    if (legacy && target.minutes > 0 && a.lots.get(id).remainingMinutes < target.minutes) {
      line.lotChanges = drawLots(a.lots, target.minutes)
      line.bankTransferredCents = line.paidCents - line.lotChanges.reduce((n, c) => n + c.amountCents, 0)
    }
    return
  }

  const refund = amount(input.amountCents, 1)
  const previous = related.reduce((sum, e) => sum + e.refundCents, 0)
  check(refund + previous <= target.cashCents, 'Refund exceeds the amount received.')
  line.refundOf = id
  line.refundCents = refund
  line.cashCents = -refund
  if (target.kind === 'purchase') {
    const lot = a.lots.get(id)
    check(refund === lot.remainingCents, 'Refund the unused Hour Bank value only.')
    line.lotChanges = [{ lot: id, minutes: -lot.remainingMinutes, amountCents: -refund }]
  } else if (target.kind === 'deposit') {
    check(refund <= a.depositCents, 'Cannot refund an applied deposit.')
    line.depositCents = -refund
  } else {
    // A combined checkout refunds the service payment first, then the tip.
    const service = Math.min(refund, Math.max(0, target.paidCents - previous))
    line.paymentCents = -service
    line.tipCents = service - refund
  }
}

export function transaction(p, a, input, legacy = false) {
  const line = base(p, input)
  const { kind, id } = line
  if (kind === 'correction' || kind === 'refund') {
    counterentry(line, a, input, legacy)
  } else {
    check(['payment', 'deposit', 'tip', 'purchase', 'adjustment'].includes(kind), 'Choose a transaction type.')
    const adjustment = kind === 'adjustment'
    const value = amount(input.amountCents ?? 0, adjustment ? 0 : 1)
    const minutes = integer(input.minutes ?? 0, 'Hour Bank minutes', -6000, 6000)
    check(!minutes || adjustment || kind === 'purchase', 'Only Hour Bank entries change minutes.')
    line.cashCents = value
    if (kind === 'deposit') line.depositCents = line.depositReceivedCents = value
    if (kind === 'payment') line.paymentCents = value
    if (kind === 'tip') line.tipCents = value
    if (adjustment) check(!value && minutes && line.note.trim(), 'Enter a time change and note.')
    if (kind === 'purchase') {
      check(minutes > 0, 'Enter positive Hour Bank minutes.')
      line.bankPurchasedCents = value
      line.rateCents = prorate(value, 60, minutes)
    }
    if (minutes > 0) line.lotChanges = [{ lot: id, minutes, amountCents: value }]
    if (minutes < 0) {
      line.lotChanges = drawLots(a.lots, -minutes)
      // A time-only adjustment cannot erase the value of paid minutes.
      line.bankTransferredCents = line.lotChanges.reduce((sum, c) => sum - c.amountCents, 0)
    }
  }
  return finalize(line)
}
