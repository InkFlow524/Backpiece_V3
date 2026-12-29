import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { loadNetwork } from '../storage/network.mjs'
import { revokeChannel } from '../notifications.mjs'
import { templates } from './catalog.mjs'
import { visible } from './events.mjs'
import { afterQuiet, defaults } from './preferences.mjs'
import { disconnectApple } from './devices.mjs'
import { deliver, enabled } from './providers.mjs'

const hash = text => createHash('sha256').update(text).digest()

export function authorized(header, env = process.env) {
  const secret = env.NOTIFICATIONS_CRON_SECRET
  return !!secret && secret.length >= 32 && typeof header === 'string' &&
    timingSafeEqual(hash(header), hash(`Bearer ${secret}`))
}

export async function unsubscribe(sql, token) {
  if (!/^[\w-]{43}$/.test(token || '')) return
  const [event] = await sql(`select actor from notification_events where network='public'
    and channel='email' and unsubscribe_hash=$1`, [hash(token).toString('hex')])
  if (!event) return
  await revokeChannel(sql, 'public', event.actor, 'email')
  await sql(`update notification_events set unsubscribe_hash=null
    where network='public' and actor=$1 and unsubscribe_hash is not null`, [event.actor])
}

async function claim(sql, env) {
  const [job] = await sql(`select * from notification_events where network='public'
    and status='queued' and due_at<=clock_timestamp() order by due_at limit 1 for update skip locked`)
  if (!job) return
  const { actor, kind, route, related, id, apns_device } = job
  const channel = apns_device ? 'apns' : job.channel
  const [recipient] = await sql(`select p.version,p.settings,p.subscription,a.email,a.email_verified_at
    from notification_preferences p join accounts a on p.actor=a.id::text
    where p.actor=$1 and p.network='public' and a.deletion_requested_at is null`, [actor])
  const settings = recipient?.version === 0 ? defaults : recipient?.settings
  const [device] = !apns_device ? [] : await sql(`select d.token,d.environment,d.topic
    from notification_apns_devices d join sessions s on d.session_hash=s.token_hash
    where d.actor=$1 and d.id=$2 and s.network='public' and s.actor=d.actor and s.expires>now()`, [actor, apns_device])
  const now = Date.now()
  const allowed = (apns_device ? device : settings?.channels?.[channel]) && settings?.topics[templates[kind][0]] &&
    enabled(channel, env) && (channel !== 'email' || recipient.email_verified_at) &&
    visible(await loadNetwork(sql, 'public'), actor, kind, route, related)
  const next = allowed && afterQuiet(now, settings)
  if (!allowed || next >= new Date(job.expires_at).getTime()) {
    await sql(`update notification_events set status='cancelled' where id=$1`, [id])
    return { skipped: true }
  }
  if (next > now) {
    await sql(`update notification_events set due_at=$2 where id=$1`, [id, new Date(next)])
    return { skipped: true }
  }
  const token = channel === 'email' ? randomBytes(32).toString('base64url') : null
  await sql(`update notification_events set status='sending',attempted_at=now(),unsubscribe_hash=$2 where id=$1`,
    [id, token && hash(token).toString('hex')])
  return {
    ...job, channel, device, email: recipient.email, subscription: recipient.subscription, phone: settings.phone, zone: settings.zone,
    unsubscribe: token && `${env.NOTIFICATIONS_ORIGIN}/api/notifications/unsubscribe?token=${token}`,
  }
}

// Commit the claim before calling providers. An interrupted request stays
// "sending" for manual reconciliation: no automatic resend after ambiguous I/O.
export async function dispatch(transaction, options = {}) {
  const summary = { accepted: 0, failed: 0, skipped: 0 }
  const deadline = Date.now() + 15000
  for (let i = 0; i < 20 && Date.now() < deadline; i++) {
    const job = await transaction(sql => claim(sql, options.env || process.env))
    if (!job) break
    if (job.skipped) {
      summary.skipped++
      continue
    }
    const result = await deliver(job, options)
    const status = result === 'expired' ? 'failed' : result
    await transaction(async sql => {
      if (result === 'expired' && job.apns_device) {
        // A late rejection for an old token must not remove its replacement.
        await disconnectApple(sql, job.actor, job.apns_device, job.device.token)
      } else if (result === 'expired') {
        const current = await sql(`select actor from notification_preferences where network='public'
          and actor=$1 and subscription->>'endpoint'=$2 for update`, [job.actor, job.subscription.endpoint])
        if (current.length) await revokeChannel(sql, 'public', job.actor, 'push')
      }
      await sql(`update notification_events set status=$2 where id=$1 and status='sending'`, [job.id, status])
    })
    summary[status === 'cancelled' ? 'skipped' : status]++
  }
  return summary
}
