import { channels, renderNotice, templates } from './notifications/catalog.mjs'
import { collectEvents, timing, upcoming, visible } from './notifications/events.mjs'
import { defaults, readSettings } from './notifications/preferences.mjs'
import { approvedNumber, enabled, validateSubscription } from './notifications/providers.mjs'
import { appleDevices, appleTargets, disconnectApple, registerApple } from './notifications/devices.mjs'

export { notificationSnapshot } from './notifications/events.mjs'
export { accountEmailEnabled, sendAccountEmail } from './notifications/providers.mjs'

const demoMode = ctx => ctx.network !== 'public' || ctx.demo !== false
const scheduled = ['consult', 'appointment', 'checkin', 'healed']
const iso = stamp => new Date(stamp).toISOString()

async function preferences({ sql, network }, actor, lock = false) {
  const [row] = await sql(`select settings,subscription,version from notification_preferences
    where network=$1 and actor=$2 ${lock ? 'for update' : ''}`, [network, actor])
  return {
    settings: row?.version ? row.settings : defaults,
    version: row?.version ?? 0, subscription: row?.subscription, exists: !!row,
  }
}

async function readiness(ctx, actor) {
  const result = { email: false, sms: false, push: false }
  if (demoMode(ctx)) return result
  const [account] = await ctx.sql(`select email_verified_at from accounts
    where id::text=$1 and deletion_requested_at is null`, [actor])
  if (!account) return result
  return { email: enabled('email') && !!account.email_verified_at, sms: enabled('sms'),
    push: enabled('push'), apns: enabled('apns') }
}

async function enqueue(s, ctx, events, now, newDevice) {
  if (!events.length) return
  const { sql, network } = ctx
  const ids = [...new Set(events.map(event => event.actor))]
  const choices = await sql(`select actor,settings from notification_preferences
    where network=$1 and actor=any($2::text[]) and version>0`, [network, ids])
  const prefs = new Map(choices.map(row => [row.actor, row.settings]))
  const devices = new Map()
  if (!demoMode(ctx) && enabled('apns')) {
    for (const { actor, id } of await appleTargets(sql, ids)) {
      if (newDevice && newDevice !== id) continue
      if (!devices.has(actor)) devices.set(actor, [])
      devices.get(actor).push(id)
    }
  }
  const rows = []
  for (const event of events) {
    const { actor, key, kind, route, related, starts } = event
    const settings = prefs.get(actor) || defaults
    if (!settings.topics[templates[kind][0]] || !visible(s, actor, kind, route, related)) continue
    const times = timing(event, settings, now)
    if (!times) continue
    const base = { actor, kind, route, related, starts, due: iso(times.due), expires: iso(times.expires) }
    // Snapshot each consenting installation as a separate outbox attempt.
    // New devices must never inherit old messages or an ambiguous send.
    for (const id of devices.get(actor) || []) {
      rows.push({ ...base, id: crypto.randomUUID(), key: `${id}:${key}`, channel: 'push', device: id, status: 'queued' })
    }
    if (newDevice) continue
    for (const [channel, active] of Object.entries(settings.channels)) {
      if (!active) continue
      const status = channel === 'inbox' ? 'inbox' :
        !demoMode(ctx) && enabled(channel) ? 'queued' : 'preview'
      rows.push({ ...base, id: crypto.randomUUID(), key, channel, status })
    }
  }
  if (rows.length) await sql(`insert into notification_events
    (id,network,actor,event_key,kind,channel,route,related,starts_at,due_at,expires_at,status,apns_device)
    select id,$1,actor,key,kind,channel,route,related,starts,due,expires,status,device
    from jsonb_to_recordset($2::jsonb) as e(id uuid,actor text,key text,kind text,channel text,
      route text,related text,starts timestamptz,due timestamptz,expires timestamptz,status text,device uuid)
    on conflict do nothing`, [network, JSON.stringify(rows)])
}

export async function syncNotifications(s, me, a, before, ctx) {
  const { sql, network } = ctx
  if (a.type === 'notifyRead') {
    await sql(`update notification_events set seen=true where network=$1 and actor=$2
      and status='inbox' and not seen and due_at<=clock_timestamp() and ($3='' or route=$3)`,
      [network, me.id, typeof a.route === 'string' ? a.route : ''])
    return
  }
  const { events, cancel } = collectEvents(s, me, before)
  if (cancel.length) await sql(`update notification_events set status='cancelled'
    where network=$1 and related=any($2::text[]) and
    (status='queued' or (status in ('preview','inbox') and due_at>clock_timestamp()))`, [network, cancel])
  await enqueue(s, ctx, events, Date.now())
}

async function log(sql, network, actor, channel, kind, status, device = null) {
  const id = crypto.randomUUID()
  await sql(`insert into notification_events(id,network,actor,event_key,channel,kind,status,route,due_at,apns_device)
    values($1,$2,$3,$4,$5,$6,$7,'notifications',clock_timestamp(),$8)`,
    [id, network, actor, `${status}:${id}`, channel, kind, status, device])
}

export async function revokeChannel(sql, network, actor, channel) {
  const { settings, exists } = await preferences({ sql, network }, actor, true)
  if (!exists || !settings.channels[channel]) return
  settings.channels[channel] = false
  if (channel === 'sms') settings.phone = ''
  await sql(`update notification_preferences set version=version+1,updated=now(),settings=$3,
    subscription=case when $4='push' then null else subscription end where network=$1 and actor=$2`,
    [network, actor, JSON.stringify(settings), channel])
  await sql(`update notification_events set status='cancelled'
    where network=$1 and actor=$2 and channel=$3 and status='queued' and apns_device is null`, [network, actor, channel])
  await log(sql, network, actor, channel, 'off', 'consent')
}

export async function actNotifications(s, me, a, ctx, session) {
  const { sql, network } = ctx
  const actor = me.id
  const demo = demoMode(ctx)
  if (a.type === 'notifications.preview') {
    if (typeof a.kind !== 'string' || !Object.hasOwn(templates, a.kind) ||
      typeof a.channel !== 'string' || !Object.hasOwn(channels, a.channel)) throw Error('Choose a sample notification.')
    // Security previews are fixed samples only; never record even that a
    // verification or reset was previewed.
    if (templates[a.kind][0] !== 'account') await log(sql, network, actor, a.channel, a.kind, 'preview')
    return { ...renderNotice(a.kind), message: 'Preview ready. Nothing was sent.' }
  }
  if (a.type === 'notifications.unsubscribe') {
    if (a.channel === 'apns' && !demo && session) {
      if (await disconnectApple(sql, actor, a.deviceId))
        await log(sql, network, actor, 'push', 'off', 'consent', a.deviceId)
      return { message: 'Apple device disconnected' }
    }
    if (!['email', 'sms', 'push'].includes(a.channel)) throw Error('Choose a delivery channel.')
    await revokeChannel(sql, network, actor, a.channel)
    return { message: 'Delivery disabled' }
  }
  if (['notifications.apnsEnable', 'notifications.apnsRefresh'].includes(a.type)) {
    if (demo || !session || !(await readiness(ctx, actor)).apns)
      throw Error('Apple notifications are unavailable.')
    await sql('insert into notification_preferences(network,actor) values($1,$2) on conflict do nothing', [network, actor])
    const registration = await registerApple(sql, actor, session, a)
    if (!registration.id) return registration
    await log(sql, network, actor, 'push', 'on', 'consent', registration.id)
    await enqueue(s, ctx, upcoming(s, actor), Date.now(), registration.id)
    return { message: 'Apple notifications enabled for this device' }
  }
  if (!['notifications.subscribe', 'notifications.save'].includes(a.type)) throw Error('Unknown notification action.')
  await sql('insert into notification_preferences(network,actor) values($1,$2) on conflict do nothing', [network, actor])
  const prev = await preferences(ctx, actor, true)
  if (prev.version !== a.version) throw Error('Settings changed. Refresh and review before saving.')
  const ready = await readiness(ctx, actor)
  const next = readSettings(a.settings, demo)
  let subscription = prev.subscription
  if (a.type === 'notifications.subscribe') {
    if (!ready.push || !next.channels.push) throw Error('Web push is unavailable.')
    subscription = validateSubscription(a.subscription)
  }
  for (const channel of ['email', 'sms', 'push']) {
    if (!next.channels[channel]) continue
    if (!demo && !ready[channel]) throw Error('This delivery channel is unavailable. Turn it off to save.')
    if (!demo && channel === 'sms' && !approvedNumber(actor, next.phone))
      throw Error('Use a number approved for this account.')
    if (!demo && channel === 'push' && !subscription) throw Error('Register this browser first.')
    if ((!prev.settings.channels[channel] || (channel === 'sms' && next.phone !== prev.settings.phone)) &&
      a.consent?.[channel] !== true) throw Error('Confirm permission for each new channel.')
  }
  if (!next.channels.push) subscription = null
  try {
    await sql(`update notification_preferences set settings=$3,subscription=$4,version=version+1,
      updated=now() where network=$1 and actor=$2`,
      [network, actor, JSON.stringify(next), subscription ? JSON.stringify(subscription) : null])
  } catch (error) {
    if (error.constraint === 'notification_device') throw Error('This browser is already connected to another account.')
    throw error
  }
  for (const channel of Object.keys(channels)) {
    const changed = prev.settings.channels[channel] !== next.channels[channel] ||
      (channel === 'sms' && prev.settings.phone !== next.phone)
    if (changed) await log(sql, network, actor, channel, next.channels[channel] ? 'on' : 'off', 'consent')
  }
  // Only recompute future reminders. Never replay a completed delivery, test
  // or past event when a channel is newly enabled or a destination changes.
  const now = Date.now()
  await sql(`delete from notification_events where network=$1 and actor=$2 and kind=any($3::text[])
    and status in ('inbox','queued','preview') and due_at>$4 and related is not null`,
    [network, actor, scheduled, iso(now)])
  const muted = Object.keys(templates).filter(kind => !next.topics[templates[kind][0]])
  const off = Object.keys(channels).filter(channel => !next.channels[channel])
  if (next.phone !== prev.settings.phone) off.push('sms')
  await sql(`update notification_events set status='cancelled' where network=$1 and actor=$2
    and (status='queued' or (status='inbox' and due_at>$3)) and
    (kind=any($4::text[]) or (apns_device is null and channel=any($5::text[])))`, [network, actor, iso(now), muted, off])
  await enqueue(s, ctx, upcoming(s, actor), now)
  return { message: 'Notification settings saved' }
}

export async function viewNotifications(s, me, ctx, data, session) {
  const { network, sql } = ctx
  const actor = me.id
  const { exists, settings, version, subscription } = await preferences(ctx, actor)
  if (!exists) {
    // One-time backfill for already scheduled work, including older networks.
    const inserted = await sql(`insert into notification_preferences(network,actor)
      values($1,$2) on conflict do nothing returning actor`, [network, actor])
    if (inserted.length) await enqueue(s, ctx, upcoming(s, actor), Date.now())
  }
  const { apns, ...ready } = await readiness(ctx, actor)
  const inbox = await sql(`select id,kind,route,related,starts_at,due_at,seen from notification_events
    where network=$1 and actor=$2 and status='inbox' and due_at<=clock_timestamp()
    order by due_at desc limit 150`, [network, actor])
  const notices = []
  for (const item of inbox) {
    if (!visible(s, actor, item.kind, item.route, item.related)) continue
    const { title, body } = renderNotice(item.kind, item.starts_at, settings.zone)
    const id = item.route.split('/')[1]
    const label = item.kind === 'message' ? data.users.find(u => u.id === id)?.name :
      data.projects.find(p => p.id === id)?.title
    notices.push({
      id: item.id, to: actor, route: item.route, kind: item.kind, text: label ? `${title} · ${label}` : title,
      body, created: iso(item.due_at), read: item.seen,
    })
  }
  data.notifications = [...notices, ...data.notifications].sort((a, b) => b.created.localeCompare(a.created))
  const history = await sql(`select id,kind,case when apns_device is null then channel else 'apns' end as channel,
    status,created,due_at,attempted_at from notification_events
    where network=$1 and actor=$2 order by created desc, id limit 60`, [network, actor])
  const planned = await sql(`select distinct on(original) id,kind,due_at,starts_at,route,related
    from (select *,case when apns_device is null then event_key else substr(event_key,38) end as original
      from notification_events where network=$1 and actor=$2 and due_at>clock_timestamp()
      and status in ('inbox','queued','preview')) plans order by original,due_at`, [network, actor])
  data.notificationCenter = {
    settings, version, ready, subscribed: !!subscription,
    ...(!demoMode(ctx) && session && {
      apple: { ready: !!apns, devices: await appleDevices(sql, actor, session) },
    }),
    pushKey: ready.push ? process.env.VAPID_PUBLIC_KEY : '',
    history: history.map(row => ({
      id: row.id, kind: row.kind, channel: row.channel, status: row.status, due: iso(row.due_at),
      created: iso(row.attempted_at || row.created),
    })),
    planned: planned.filter(row => visible(s, actor, row.kind, row.route, row.related))
      .sort((a,b) => new Date(a.due_at) - new Date(b.due_at)).slice(0, 20)
      .map(row => ({ id: row.id, kind: row.kind, due: iso(row.due_at), route: row.route })),
  }
  return data
}

export async function purgeNotifications(sql, network, actor) {
  await sql('delete from notification_events where network=$1 and actor=$2', [network, actor])
  await sql('delete from notification_preferences where network=$1 and actor=$2', [network, actor])
}
