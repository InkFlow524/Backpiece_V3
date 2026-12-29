import { validDevice } from './apns.mjs'

// Never include the session hash or APNs token in a client projection.
export async function appleDevices(sql, actor, session) {
  return sql(`select d.id,d.created,d.session_hash=$2 as current
    from notification_apns_devices d join sessions s on s.token_hash=d.session_hash
    where d.actor=$1 and s.network='public' and s.actor=d.actor and s.expires>now()
    order by d.created desc`, [actor, session])
}

export async function appleTargets(sql, actors, env = process.env) {
  return sql(`select d.actor,d.id from notification_apns_devices d
    join sessions s on s.token_hash=d.session_hash
    where d.actor=any($1::text[]) and s.network='public' and s.actor=d.actor and s.expires>now()
    and d.environment=$2 and d.topic=$3`, [actors, env.APNS_ENVIRONMENT, env.APNS_TOPIC])
}

export async function registerApple(sql, actor, session, action) {
  const { device, deviceId, consent } = action
  const refresh = action.type === 'notifications.apnsRefresh'
  if (!validDevice(device)) throw Error('Check the Apple app and notification environment.')
  if (!refresh && consent !== true) throw Error('Confirm permission for this Apple device.')
  const { token, environment, topic } = device
  // A status update can rotate a token for an existing opt-in only. Never
  // upsert on refresh: a remote opt-out or account switch must win the race.
  try {
    if (refresh) {
      const updated = await sql(`update notification_apns_devices d set token=$4
        where actor=$1 and session_hash=$2 and id::text=$3 and environment=$5 and topic=$6
        and exists(select 1 from sessions where token_hash=$2 and actor=$1 and network='public' and expires>now())
        and token<>$4 returning id`, [actor, session, deviceId, token, environment, topic])
      return { refreshed: !!updated.length }
    }
    await sql(`delete from notification_apns_devices d using sessions s
      where d.session_hash=s.token_hash and s.expires<=now() and d.token=$1`, [token])
    const [row] = await sql(`insert into notification_apns_devices(id,actor,session_hash,token,environment,topic)
      select $1,actor,token_hash,$4,$5,$6 from sessions
      where actor=$2 and network='public' and token_hash=$3 and expires>now()
      returning id`, [crypto.randomUUID(), actor, session, token, environment, topic])
    if (!row) throw Error('Sign in again to connect this device.')
    return row
  } catch (error) {
    if (error.code === '23505') throw Error('This Apple device is already connected. Disconnect it first.')
    throw error
  }
}

export async function disconnectApple(sql, actor, deviceId, token = null) {
  const removed = await sql(`delete from notification_apns_devices
    where actor=$1 and id::text=$2 and ($3::text is null or token=$3) returning id`, [actor, deviceId, token])
  if (!removed.length) return false
  await sql(`update notification_events set status='cancelled'
    where network='public' and actor=$1 and apns_device=$2 and status='queued'`, [actor, deviceId])
  return true
}

// Tear down installation bindings without touching notification_preferences.
export async function revokeAppleSessions(sql, sessionHashes) {
  const hashes = [...new Set(sessionHashes.filter(Boolean))]
  if (!hashes.length) return
  await sql(`update notification_events set status='cancelled'
    where network='public' and status='queued' and apns_device in (
      select id from notification_apns_devices where session_hash=any($1::text[]))`, [hashes])
  await sql('delete from notification_apns_devices where session_hash=any($1::text[])', [hashes])
}
