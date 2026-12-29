import { transaction } from '../db.mjs'
import { loadNetwork, saveNetwork } from '../storage/network.mjs'
import { notificationSnapshot, syncNotifications } from '../notifications.mjs'
import { now, uid } from '../common.mjs'
import { paymentResult, stripeJob } from '../stripe.mjs'
import { credit, projectFor, refundLine, refundPaid } from './checkout.mjs'
import { metadataMatches } from './connect.mjs'
import { provider, signedEvent } from './provider.mjs'

function applyRefund(s, p, data) {
  if (data.object !== 'refund' || data.livemode === true || !/^re_[a-zA-Z0-9]+$/.test(data.id) ||
    !p.intent || data.payment_intent !== p.intent || data.currency !== 'usd') return
  const refund = p.refunds.find((r) => r.id === data.metadata?.bp_refund)
  if (!refund || refund.status !== 'pending' || refund.amountCents !== data.amount ||
    (refund.providerId && refund.providerId !== data.id) ||
    p.refunds.some((r) => r !== refund && r.providerId === data.id)) return
  refund.providerId = data.id
  if (data.status === 'succeeded') refundPaid(s, p, refund)
  if (['failed', 'canceled'].includes(data.status)) {
    refund.status = 'failed'
    refund.completed = now()
    p.status = p.refundedCents ? 'partial_refund' : 'paid'
  }
}

// A charge.refunded notification is a cumulative amount, not proof of any
// specific refund's success. Reconcile a discrepancy against expanded data
// from the server's test-key GET, never against client-supplied amounts.
function reviewCharge(s, p, charge, fromApi) {
  if (!charge || charge.object !== 'charge' || charge.livemode !== false || charge.payment_intent !== p.intent ||
      charge.currency !== 'usd' || charge.amount !== p.amountCents || !Number.isSafeInteger(charge.amount_refunded)) return
  if (fromApi && p.paidAt) {
    for (const item of charge.refunds?.data || []) {
      if (item.object !== 'refund' || item.livemode === true || item.currency !== 'usd' ||
        !/^re_[a-zA-Z0-9]+$/.test(item.id) || item.payment_intent !== p.intent ||
        item.charge !== charge.id || item.status !== 'succeeded' ||
        p.refunds.some((r) => r.providerId === item.id && r.status === 'succeeded')) continue
      if (item.metadata?.bp_refund) {
        applyRefund(s, p, item)
        continue
      }
      if (p.status === 'refunding' || !Number.isSafeInteger(item.amount) || item.amount <= 0 ||
        p.refundedCents + item.amount > charge.amount_refunded) continue
      const refund = { id: uid(), providerId: item.id, amountCents: item.amount, created: now(), status: 'pending' }
      try {
        refundLine(structuredClone(projectFor(s, p)), p, refund)
      } catch {
        // An externally refunded, already-spent lot requires manual review.
        continue
      }
      p.refunds.push(refund)
      refundPaid(s, p, refund)
    }
  }
  if (charge.amount_refunded > p.refundedCents && p.status !== 'refunding') p.needsReview = true
  if (fromApi && charge.amount_refunded === p.refundedCents) delete p.needsReview
}

// The same state machine handles a provider response, webhook and retries.
// Status, provider IDs and ledger references are committed in one transaction.
export function applyStripe(s, network, id, data, fromApi = false) {
  const p = s?.payments?.find((payment) => payment.id === id && payment.mode === 'stripe')
  const meta = data?.metadata
  if (!p || !p.started || meta?.bp_network !== network || meta.bp_payment !== p.id ||
      meta.bp_attempt !== p.attempt || data.currency !== 'usd' || data.livemode === true ||
      !metadataMatches(p, meta)) return
  if (data.object === 'refund') {
    applyRefund(s, p, data)
  } else if (data.object === 'charge' && p.intent) {
    reviewCharge(s, p, data, false)
  } else {
    if (data.object !== 'payment_intent' || data.livemode !== false || !/^pi_[a-zA-Z0-9]+$/.test(data.id) ||
        data.amount !== p.amountCents || (p.intent && p.intent !== data.id) ||
        s.payments.some((other) => other !== p && other.intent === data.id)) return
    if (p.status === 'processing') {
      if (data.status === 'succeeded' && data.amount_received !== p.amountCents) return
      p.intent = data.id
      if (data.status === 'succeeded') credit(s, p)
      if (data.status === 'requires_payment_method') p.status = 'failed'
      if (data.status === 'canceled') p.status = 'cancelled'
    }
    if (p.paidAt && data.status === 'succeeded') reviewCharge(s, p, data.latest_charge, fromApi)
  }
  return paymentResult(p)
}

export function settleStripe(network, id, data, fromApi = false, run = transaction) {
  return run(async (sql) => {
    const action = { type: 'stripe.settle', payment: id }
    const s = await loadNetwork(sql, network, { action })
    const payment = s?.payments?.find((p) => p.id === id)
    const collector = payment && s.users.find((user) => user.id === payment.actor && user.role === 'collector')
    if (!collector) return
    const before = notificationSnapshot(s)
    const original = JSON.stringify(payment)
    const result = applyStripe(s, network, id, data, fromApi)
    if (result && original !== JSON.stringify(payment)) {
      await syncNotifications(s, collector, action, before, { network, demo: network !== 'public', sql })
      await saveNetwork(sql, network, s)
    }
    return result
  })
}

export async function finishStripe(result, adapter = provider(), settle = settleStripe) {
  const job = result?.[stripeJob]
  if (!job) return
  delete result[stripeJob]
  try {
    const data = await adapter.process(job)
    const verified = await settle(job.network, job.payment.id, data, true)
    if (verified) {
      Object.assign(result, verified, { refresh: true })
      return
    }
  } catch {
    // A timeout can occur after the charge succeeded. Keep the claim held
    // and permit idempotent reconciliation, never a second payment attempt.
  }
  result.message = 'Stripe test result not verified. Check status in Payments.'
}

const events = new Map([
  ['payment_intent.succeeded', 'payment_intent'], ['payment_intent.payment_failed', 'payment_intent'],
  ['payment_intent.canceled', 'payment_intent'], ['charge.refunded', 'charge'],
  ['refund.created', 'refund'], ['refund.updated', 'refund'], ['refund.failed', 'refund'],
])

export async function webhook(req, env = process.env, settle = settleStripe) {
  const signature = req.headers.get('stripe-signature')
  if (!signature) return new Response(null, { status: 400 })
  const chunks = []
  let length = 0
  for await (const chunk of req.body || []) {
    length += chunk.byteLength
    if (length > 1024 * 1024) return new Response(null, { status: 413 })
    chunks.push(chunk)
  }
  const event = signedEvent(Buffer.concat(chunks), signature, env)
  if (!event) return new Response(null, { status: 400 })
  const data = event.data.object
  const { bp_network: network, bp_payment: id } = data.metadata || {}
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
  if (events.has(event.type) && events.get(event.type) === data.object &&
      (network === 'public' || uuid.test(network)) && uuid.test(id)) {
    try {
      await settle(network, id, data)
    } catch {
      return new Response(null, { status: 503 })
    }
  }
  return new Response(null, { status: 204 })
}
