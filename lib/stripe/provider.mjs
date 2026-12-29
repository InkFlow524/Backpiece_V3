import { createHmac, timingSafeEqual } from 'node:crypto'
import { connectPrepEnabled, routingMetadata } from './connect.mjs'

// No configurable host, customer-provided PaymentMethod, connected account,
// email, return URL or live-mode path. Even the negative fixture is fixed.
const root = 'https://api.stripe.com/v1'
const idPattern = /^(pi|re)_[a-zA-Z0-9]+$/
const testKey = /^sk_test_[a-zA-Z0-9]{12,}$/
const signingSecret = /^whsec_[a-zA-Z0-9_]{12,}$/

export function stripeReady(env = process.env) {
  return testKey.test(env.STRIPE_TEST_SECRET_KEY) && signingSecret.test(env.STRIPE_TEST_WEBHOOK_SECRET)
}

// Refund objects can omit livemode. For those, require the verified envelope
// or test-only API transport, plus a match to the recorded test intent.
function testObject(data) {
  return data?.livemode === false || (data?.object === 'refund' && data.livemode === undefined)
}

export function signedEvent(raw, signature, env = process.env, now = Date.now()) {
  if (!stripeReady(env) || !signature || signature.length > 4096) return null
  const values = signature.split(',').map((field) => field.trim())
  const stamps = values.filter((field) => /^t=\d+$/.test(field))
  if (stamps.length !== 1) return null
  const stamp = stamps[0].slice(2)
  if (Math.abs(now / 1000 - Number(stamp)) > 300) return null
  const expected = createHmac('sha256', env.STRIPE_TEST_WEBHOOK_SECRET).update(`${stamp}.`).update(raw).digest()
  if (!values.some((field) => /^v1=[a-f0-9]{64}$/i.test(field) &&
    timingSafeEqual(expected, Buffer.from(field.slice(3), 'hex')))) return null
  try {
    const event = JSON.parse(raw.toString('utf8'))
    return event?.object === 'event' && event.livemode === false && !event.account &&
      testObject(event.data?.object) ? event : null
  } catch {
    return null
  }
}

function checkId(id, prefix) {
  if (!idPattern.test(id) || !id.startsWith(prefix)) throw Error('Invalid test reference.')
  return id
}

export function provider(env = process.env, send = fetch) {
  async function request(path, key, form) {
    if (!stripeReady(env)) throw Error('Stripe test mode is not configured.')
    const headers = { Authorization: `Bearer ${env.STRIPE_TEST_SECRET_KEY}` }
    if (key) headers['Idempotency-Key'] = key
    const response = await send(root + path, {
      method: key ? 'POST' : 'GET', headers, body: key ? new URLSearchParams(form) : undefined,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
    })
    const data = await response.json()
    if (response.ok && testObject(data)) return data
    // A decline is an authoritative state only when Stripe supplies the intent.
    if (response.status === 402 && data?.error?.payment_intent?.livemode === false)
      return data.error.payment_intent
    throw Error('Stripe test result not confirmed.')
  }
  return {
    async process({ network, payment: p }) {
      const refund = p.refunds.find((item) => item.status === 'pending')
      const metadata = {
        'metadata[bp_network]': network, 'metadata[bp_payment]': p.id, 'metadata[bp_attempt]': p.attempt,
        ...(connectPrepEnabled(env) && p.routing ? routingMetadata(p.routing) : {}),
      }
      if (refund?.providerId) return request(`/refunds/${checkId(refund.providerId, 're_')}`)
      if (refund) {
        checkAge(refund.created)
        return request('/refunds', `bp:refund:${refund.id}`, {
          ...metadata, 'metadata[bp_refund]': refund.id, amount: refund.amountCents,
          payment_intent: checkId(p.intent, 'pi_'),
        })
      }
      if (p.intent) return request(`/payment_intents/${checkId(p.intent, 'pi_')}?expand[]=latest_charge.refunds`)
      checkAge(p.started)
      return request('/payment_intents', `bp:pay:${p.attempt}`, {
        ...metadata, amount: p.amountCents, currency: 'usd', confirm: true, 'payment_method_types[]': 'card',
        payment_method: p.decline ? 'pm_card_chargeDeclined' : 'pm_card_visa',
        'expand[]': 'latest_charge',
      })
    },
  }
}

// Stripe may prune POST idempotency keys after 24h. Never create another
// charge/refund to resolve an old ambiguous timeout; accept a verified event.
function checkAge(started) {
  if (!(Date.now() - Date.parse(started) < 23 * 3600000)) throw Error('Awaiting Stripe verification.')
}
