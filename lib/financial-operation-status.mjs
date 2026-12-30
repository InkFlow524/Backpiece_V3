import { digest } from './storage/records.mjs'
import { expired } from './stripe/checkout.mjs'

// These mutations don't keep their own request ID on the resulting record.
// Link only the server-created/validated ID, in the same transaction as the
// durable request row. Never infer a payment from a client-supplied target.
export async function linkFinancialEffect(sql, network, actor, state, action, result) {
  if (!action.requestId) return
  let id
  switch (action.type) {
    case 'stripe.confirm':
    case 'stripe.cancel':
    case 'stripe.release':
      id = result.payment
      break
    case 'project.offer':
      id = state.projects.find(p => p.id === result.id)?.offers.at(-1)?.id
      break
    case 'commercial.grant':
      id = state.studioGrants.at(-1)?.id
      break
    case 'commercial.agreement':
    case 'project.claim':
    case 'project.complete':
      id = result.id
      break
  }
  if (id) await sql(
    'insert into network_operations(network,actor,operation) values ($1,$2,$3)',
    [network, actor, `effect:${digest(action.requestId)}:${action.type}:${id}`],
  )
}

export async function financialStatus(sql, network, actor, state, key) {
  const hash = digest(key)
  const request = `request:${hash}`
  const prefix = `effect:${hash}:`
  const rows = await sql(
    `select operation from network_operations where network=$1 and actor=$2
     and (operation=$3 or operation like $4)`,
    [network, actor, request, `${prefix}%`],
  )
  const recorded = rows.some(r => r.operation === request)
  const link = rows.find(r => r.operation.startsWith(prefix))?.operation.slice(prefix.length)
  const inspected = recorded ? inspectFinancialOperation(state, actor, key, link) : { effect: 'none' }
  return {
    recorded,
    committed: inspected.effect === 'succeeded',
    effect: inspected.effect,
    paymentStatus: inspected.status,
    kind: inspected.kind,
  }
}

function ledgerHit(state, actor, requestId) {
  for (const p of state.projects || []) {
    const line = p.ledger?.find((e) => e.idempotencyKey === requestId && (!actor || e.author === actor))
    if (line) return { kind: 'ledger', projectId: p.id, lineKind: line.kind }
  }
  return null
}

function paymentEffect(payment) {
  const status = expired(payment) ? 'expired' : payment.status
  const effect = {
    paid: 'succeeded', partial_refund: 'partial_refund', refunded: 'refunded',
    failed: 'failed', expired: 'failed', cancelled: 'failed',
    processing: 'pending', reserved: 'pending', refunding: 'pending',
  }[status]
  return { kind: 'payment', status, effect: payment.needsReview ? 'pending' : effect || 'none' }
}

/** Match durable request IDs to authoritative ledger effects (not merely operation rows). */
export function inspectFinancialOperation(state, actor, requestId, link = '') {
  const key = typeof requestId === 'string' ? requestId.trim() : ''
  if (!key || !state || !actor) return { effect: 'none' }

  const [type, id] = link.split(':')
  for (const payment of state.payments || []) {
    if (payment.actor === actor && payment.requestId === key) return paymentEffect(payment)
    if (payment.artist === actor) {
      const refund = payment.refunds?.find(r => r.requestId === key)
      if (refund) return { kind: 'refund', status: payment.status, effect: refund.status }
    }
    if (payment.id !== id) continue
    if (type === 'stripe.confirm' && payment.actor === actor) return paymentEffect(payment)
    if (type === 'stripe.cancel' && [payment.actor, payment.artist].includes(actor) && payment.status === 'cancelled')
      return { kind: 'cancellation', status: payment.status, effect: 'succeeded' }
    if (type === 'stripe.release' && payment.artist === actor && payment.released)
      return { kind: 'release', status: payment.status, effect: 'succeeded' }
  }

  const expense = state.expenses?.find((e) => e.owner === actor && e.requestId === key)
  if (expense) return { effect: 'succeeded', kind: 'expense' }

  const ledger = ledgerHit(state, actor, key)
  if (ledger) return { effect: 'succeeded', ...ledger }

  const invoice = state.billingDocuments?.find((d) => d.artist === actor && d.requestId === key)
  if (invoice) return { effect: 'succeeded', kind: 'invoice' }

  const settle = state.studioSettlements?.find((r) => r.artist === actor && r.requestId === key)
  if (settle) return { effect: 'succeeded', kind: 'settlement' }

  if (type === 'project.offer' && state.projects.some(p => p.artist === actor && p.offers?.some(o => o.id === id)))
    return { effect: 'succeeded', kind: 'offer' }
  if (type === 'project.complete' && state.projects.some(p => p.artist === actor && p.id === id && p.status === 'completed'))
    return { effect: 'succeeded', kind: 'completion' }
  if (type === 'project.claim' && state.projects.some(p => p.collector === actor && p.id === id && p.post))
    return { effect: 'succeeded', kind: 'claim' }
  if (type === 'commercial.agreement' && state.studioAgreements?.some(t => t.artist === actor && t.id === id))
    return { effect: 'succeeded', kind: 'agreement' }
  if (type === 'commercial.grant' && state.studioGrants?.some(g => g.id === id &&
    state.studioAgreements?.some(t => t.artist === actor && t.id === g.agreement)))
    return { effect: 'succeeded', kind: 'grant' }

  return { effect: 'none' }
}