import { renderNotice } from './catalog.mjs'
import { configured, sendApple } from './apns.mjs'

export function enabled(channel, env = process.env) {
  if (env.NOTIFICATIONS_MODE !== 'live' || !env.NOTIFICATIONS_CHANNELS?.split(',').includes(channel)) return false
  try {
    const url = new URL(env.NOTIFICATIONS_ORIGIN)
    if (url.protocol !== 'https:' || url.origin !== env.NOTIFICATIONS_ORIGIN) return false
  } catch {
    return false
  }
  switch (channel) {
    case 'email':
    case 'account':
      return !!(env.RESEND_API_KEY && env.NOTIFICATIONS_FROM)
    case 'sms':
      return !!(env.TWILIO_AUTH_TOKEN && /^AC[a-f\d]{32}$/i.test(env.TWILIO_ACCOUNT_SID) &&
        phoneValid(env.TWILIO_FROM) && env.NOTIFICATIONS_SMS_ALLOWLIST)
    case 'push':
      return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT)
    case 'apns':
      return configured(env)
    default:
      return false
  }
}

export const phoneValid = value => typeof value === 'string' && /^\+[1-9]\d{7,14}$/.test(value)
export const approvedNumber = (actor, phone, env = process.env) =>
  phoneValid(phone) && !!env.NOTIFICATIONS_SMS_ALLOWLIST?.split(',').includes(`${actor}:${phone}`)

// Restrict the service endpoint before giving the subscription to web-push.
export function validateSubscription(input) {
  const invalid = () => { throw Error('Register a supported browser on this device.') }
  if (typeof input?.endpoint !== 'string' || input.endpoint.length > 2048) invalid()
  let url
  try { url = new URL(input.endpoint) } catch { invalid() }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
    !['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname) ||
    !/^\/[\w:/=-]+$/.test(url.pathname)) invalid()
  const { auth, p256dh } = input.keys || {}
  if (typeof auth !== 'string' || typeof p256dh !== 'string' ||
    !/^[\w-]{22}$/.test(auth) || !/^[\w-]{87}$/.test(p256dh) ||
    Buffer.from(p256dh, 'base64url')[0] !== 4) invalid()
  return { endpoint: url.href, keys: { auth, p256dh } }
}

async function mail({ to, title, text, unsubscribe, id }, env, request) {
  const response = await request('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': id },
    body: JSON.stringify({
      from: env.NOTIFICATIONS_FROM, to: [to], subject: `Backpiece · ${title}`, text,
      ...(unsubscribe && { headers: {
        'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      } }),
    }),
  })
  return response.ok
}

export const accountEmailEnabled = () => enabled('account')

// Single-use, requested security emails never enter the event/history tables.
export async function sendAccountEmail({ network, email, kind, code }, env = process.env, request = fetch) {
  if (network !== 'public' || !enabled('account', env)) return { status: 'preview' }
  if (!['verification', 'recovery'].includes(kind) || typeof code !== 'string' || !code ||
    code.length > 2048 || /[\r\n]/.test(code) || typeof email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(email))
    return { status: 'failed' }
  const { title, body } = renderNotice(kind)
  try {
    const ok = await mail({
      id: crypto.randomUUID(), to: email, title,
      text: `${body}\n\n${code}\n\nNever share this code. If you didn't request this, ignore this email.`,
    }, env, request)
    return { status: ok ? 'accepted' : 'failed' }
  } catch {
    return { status: 'failed' }
  }
}

export async function deliver(job, { env = process.env, request = fetch, push, apns } = {}) {
  const { channel, network, actor, id, subscription, phone, email, unsubscribe, kind, starts_at, zone } = job
  if (network !== 'public' || !enabled(channel, env)) return 'cancelled'
  const link = `${env.NOTIFICATIONS_ORIGIN}/#notifications`
  try {
    if (channel === 'apns') return await sendApple(job, env, apns)
    const { title, body } = renderNotice(kind, starts_at, zone)
    if (channel === 'email' && email && unsubscribe) {
      return await mail({ id, to: email, title, unsubscribe,
        text: `${body}\n${link}\n\nUnsubscribe from Backpiece email notifications: ${unsubscribe}`,
      }, env, request) ? 'accepted' : 'failed'
    }
    if (channel === 'sms' && approvedNumber(actor, phone, env)) {
      const sid = env.TWILIO_ACCOUNT_SID
      const auth = Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')
      const response = await request(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Basic ${auth}` },
        body: new URLSearchParams({
          From: env.TWILIO_FROM, To: phone, Body: `Backpiece: ${title}. ${body} ${link} Reply STOP to opt out.`,
        }),
      })
      return response.ok ? 'accepted' : 'failed'
    }
    if (channel === 'push' && subscription) {
      const target = validateSubscription(subscription)
      const service = push || (await import('web-push'))
      await service.sendNotification(target, JSON.stringify({ id, title, body }), {
        TTL: 3600, timeout: 8000, vapidDetails: {
          subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY,
        },
      })
      return 'accepted'
    }
    return 'cancelled'
  } catch (e) {
    return channel === 'push' && [404, 410].includes(e.statusCode) ? 'expired' : 'failed'
  }
}
