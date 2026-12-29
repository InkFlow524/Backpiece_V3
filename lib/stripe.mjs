import { now, uid } from './common.mjs'
import { check, integer } from './finance/money.mjs'
import { available, busy, credit, expired, holding, projectFor, quote, refundLine, refundPaid, release } from './stripe/checkout.mjs'
import {
  connectPrepEnabled, lockRouting, previewConnectRequest, registerTestRecipient,
  rejectClientRouting, resolveRouting, viewConnect,
} from './stripe/connect.mjs'
import { stripeReady } from './stripe/provider.mjs'

// Not JSON-serializable or forgeable via API payloads. Only the server route
// has access to the work item after the authenticated transaction commits.
export const stripeJob = Symbol('stripeJob')
const mode = (env) => stripeReady(env) ? 'stripe' : 'simulation'
const participant = (p, me) => me.role === 'collector' && p.actor === me.id ||
  me.role === 'artist' && p.artist === me.id

export function viewStripe(s, me, ctx) {
  const payments = (s.payments || []).filter((p) => participant(p, me)).map((p) => ({
    id: p.id, title: p.title, project: p.project, post: p.post, purpose: p.purpose,
    minutes: p.minutes, amountCents: p.amountCents, created: p.created, expires: p.expires,
    mode: p.mode, status: expired(p) ? 'expired' : p.status, paidAt: p.paidAt, released: p.released,
    entry: p.entry, decline: p.decline,
    refundedCents: p.refundedCents, needsReview: !!p.needsReview,
    refunds: p.refunds.map(({ id, amountCents, created, completed, status }) =>
      ({ id, amountCents, created, completed, status })),
    ...(connectPrepEnabled(ctx?.env) && p.routing?.label ? {
      connectMode: p.routing.mode,
      displayLabel: p.routing.label,
      displayOnly: true,
    } : {}),
  }))
  return {
    stripe: {
      mode: mode(ctx?.env),
      payments,
      connect: viewConnect(me, null, ctx?.env, s),
    },
  }
}

export function guardStripe(s, me, a) {
  if (!s.payments?.length) return
  if (a.type === 'project.claim') {
    const post = s.posts.find((item) => item.id === a.post)
    if (post) available(s, me.id, post)
  }
  if (a.type === 'visibility') {
    check(!s.payments.some((p) => p.post === a.id && holding(p)), 'Resolve this reserved checkout first.')
  }
  if (/^(project|finance)\./.test(a.type)) {
    const project = s.projects.find((p) => p.id === a.id || p.id === a.project)
    if (!project) return
    check(!s.payments.some((p) => p.project === project.id && busy(p)), 'Resolve the payment in progress first.')
    if (a.entry && project.ledger.some((e) => e.id === a.entry && e.reference?.startsWith('bp:')))
      throw Error('Use the original payment receipt to issue a refund.')
  }
}

export function paymentResult(p) {
  return { payment: p.id, project: p.project, status: expired(p) ? 'expired' : p.status }
}

function dispatch(p, ctx) {
  check(p.mode === 'stripe' && stripeReady(ctx.env) && ctx.network, 'Stripe test mode is unavailable.')
  const result = paymentResult(p)
  result[stripeJob] = { network: ctx.network, payment: structuredClone(p) }
  return result
}

function processPayment(s, p, ctx) {
  p.started = now()
  p.status = 'processing'
  if (p.mode === 'stripe') {
    lockRouting(s, p, resolveRouting(s, p))
    // Exercise the very same ledger rules before creating the out-of-transaction job.
    // Project and inventory locks stay logical (processing) until confirmed.
    const preview = p.post ? {
      posts: [structuredClone(s.posts.find((post) => post.id === p.post))],
      users: s.users, projects: [], payments: s.payments,
    } : { projects: [structuredClone(projectFor(s, p))] }
    credit(preview, { ...p })
    return dispatch(p, ctx)
  }
  if (p.decline) p.status = 'failed'
  else credit(s, p)
  return paymentResult(p)
}

function requestId(a) {
  check(typeof a.requestId === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(a.requestId), 'Refresh checkout and retry.')
  return a.requestId
}

function start(s, me, a, ctx) {
  rejectClientRouting(a)
  const key = requestId(a)
  const prior = s.payments.find((p) => p.actor === me.id && p.requestId === key)
  if (prior) {
    check(prior.purpose === a.purpose && prior.amountCents === a.amountCents && prior.mode === a.mode &&
      (prior.post ? prior.post === a.post : prior.project === a.project) &&
      prior.decline === (a.scenario === 'decline') && (prior.offer || '') === (a.offer || '') &&
      (!prior.minutes || prior.minutes === a.minutes), 'This checkout identifier is already in use.')
    return paymentResult(prior)
  }
  const fields = quote(s, me, a)
  integer(fields.amountCents, 'payment cents', fields.post ? 0 : 1, 99999999)
  check(fields.amountCents === a.amountCents, 'The amount changed. Review checkout again.')
  check(a.mode === (fields.amountCents ? mode(ctx.env) : 'simulation'), 'Payment mode changed. Refresh checkout.')
  check(!fields.amountCents || a.mode !== 'stripe' || fields.amountCents >= 50, 'Stripe test minimum is $0.50.')
  const p = { ...fields, id: uid(), attempt: uid(), requestId: key, created: now(), purpose: a.purpose,
    mode: a.mode, decline: a.scenario === 'decline', refunds: [], refundedCents: 0, env: ctx.env }
  lockRouting(s, p, resolveRouting(s, p))
  s.payments.unshift(p)
  if (!p.post || !p.amountCents) return processPayment(s, p, ctx)
  p.status = 'reserved'
  p.expires = new Date(Date.now() + 15 * 60000).toISOString()
  return paymentResult(p)
}

function refundPayment(s, p, a, ctx) {
  const key = requestId(a)
  const prior = p.refunds.find((r) => r.requestId === key)
  if (prior) {
    check(prior.amountCents === a.amountCents, 'This refund identifier is already in use.')
    return paymentResult(p)
  }
  check(a.refundedCents === p.refundedCents, 'The refundable amount has changed. Review this receipt.')
  check(['paid','partial_refund'].includes(p.status) && !p.needsReview &&
    !s.payments.some((other) => other.project === p.project && busy(other)), 'Resolve pending payments first.')
  const amountCents = integer(a.amountCents, 'refund cents', 1, p.amountCents - p.refundedCents)
  const refund = { id: uid(), created: now(), requestId: key, amountCents, status: 'pending' }
  // A used bank lot or applied deposit may no longer be refundable. Check the
  // ledger before dispatching, then lock conflicting writes until settlement.
  refundLine(structuredClone(projectFor(s, p)), p, refund)
  p.refunds.push(refund)
  p.status = 'refunding'
  if (p.mode === 'stripe') return dispatch(p, ctx)
  refundPaid(s, p, refund)
  return paymentResult(p)
}

export function actStripe(s, me, a, ctx = {}) {
  s.payments ??= []
  if (a.type === 'stripe.pay') return start(s, me, a, ctx)
  const p = s.payments.find((item) => item.id === a.payment && participant(item, me))
  check(p, 'Payment unavailable.')
  if (expired(p)) {
    p.status = 'expired'
    return paymentResult(p)
  }
  switch (a.type) {
    case 'stripe.confirm':
      check(me.id === p.actor, 'Only the collector can confirm checkout.')
      if (p.status !== 'reserved') return paymentResult(p)
      check(quote(s, me, p, p.id).amountCents === p.amountCents, 'Flash terms changed. Cancel and retry.')
      return processPayment(s, p, ctx)
    case 'stripe.cancel':
      check(p.status === 'reserved' || p.status === 'cancelled', 'A submitted payment cannot be abandoned.')
      p.status = 'cancelled'
      return paymentResult(p)
    case 'stripe.retry':
      check(me.id === p.actor && p.status === 'failed', 'This payment cannot be retried.')
      return start(s, me, { ...p, requestId: requestId(a), scenario: 'success' }, ctx)
    case 'stripe.reconcile':
      check(['processing','paid','partial_refund','refunding'].includes(p.status), 'No pending verification.')
      return dispatch(p, ctx)
    case 'stripe.refund':
      check(me.id === p.artist, 'Only the project artist can issue refunds.')
      return refundPayment(s, p, a, ctx)
    case 'stripe.release':
      check(me.id === p.artist && p.post, 'Only the flash artist can return inventory.')
      if (!p.released) release(s, p)
      return paymentResult(p)
    case 'stripe.connect.register':
      return registerTestRecipient(s, me, { ...a, env: ctx.env })
    case 'stripe.connect.preview':
      check(participant(p, me), 'Payment unavailable.')
      return { preview: previewConnectRequest(s, p, ctx.env) }
    default:
      throw Error('Unknown payment action.')
  }
}
