const PAID = new Set(['paid', 'partial_refund'])
const FAILED = new Set(['failed', 'cancelled', 'expired'])
const IN_FLIGHT = new Set(['processing', 'reserved', 'refunding'])

function ledgerHit(state, actor, requestId) {
  for (const p of state.projects || []) {
    const line = p.ledger?.find((e) => e.idempotencyKey === requestId && (!actor || e.author === actor))
    if (line) return { kind: 'ledger', projectId: p.id, lineKind: line.kind }
  }
  return null
}

function paymentHit(state, actor, requestId) {
  for (const key of [requestId, `${requestId}:tip`]) {
    const payment = state.payments?.find((p) => p.actor === actor && p.requestId === key)
    if (!payment) continue
    if (PAID.has(payment.status)) return { kind: 'payment', status: payment.status, succeeded: true }
    if (FAILED.has(payment.status)) return { kind: 'payment', status: payment.status, succeeded: false }
    if (IN_FLIGHT.has(payment.status)) return { kind: 'payment', status: payment.status, succeeded: false, pending: true }
  }
  return null
}

/** Match durable request IDs to authoritative ledger effects (not merely operation rows). */
export function inspectFinancialOperation(state, actor, requestId) {
  const key = typeof requestId === 'string' ? requestId.trim() : ''
  if (!key || !state || !actor) return { effect: 'none' }

  const payment = paymentHit(state, actor, key)
  if (payment) {
    if (payment.succeeded) return { effect: 'succeeded', ...payment }
    if (payment.pending) return { effect: 'pending', ...payment }
    return { effect: 'failed', ...payment }
  }

  const expense = state.expenses?.find((e) => e.owner === actor && e.requestId === key)
  if (expense) return { effect: 'succeeded', kind: 'expense' }

  const ledger = ledgerHit(state, actor, key)
  if (ledger) return { effect: 'succeeded', ...ledger }

  const invoice = state.billingDocuments?.find((d) => d.artist === actor && d.requestId === key)
  if (invoice) return { effect: 'succeeded', kind: 'invoice' }

  const settle = state.studioSettlements?.find((r) => r.artist === actor && r.requestId === key)
  if (settle) return { effect: 'succeeded', kind: 'settlement' }

  return { effect: 'none' }
}