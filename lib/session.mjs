import sharp from 'sharp'
import { transaction } from './db.mjs'
import { mutate, register, seed, view, mediaVisible } from './network.mjs'
import { now, uid } from './common.mjs'
import { createNetworkState, loadNetwork, networkVersion, saveNetwork, StorageError } from './storage/network.mjs'
import { prepareAssistant, sanitizedPrior } from './assistant.mjs'
import { accountEmailEnabled, sendAccountEmail, notificationSnapshot, syncNotifications,
  actNotifications, viewNotifications } from './notifications.mjs'
import { revokeAppleSessions } from './notifications/devices.mjs'
import { canPublishMedia, canViewProfile, guardAction, hidden, protectView } from './privacy.mjs'
import { canonicalDemoSeed } from './catalog-identity.mjs'
import { projectPublicShare } from './share-public.mjs'
import { accountView, actAccount, getAccount, insertAccount, isAdmin } from './privacy/accounts.mjs'
import { actPrivacy, completeDeletionReview, viewPrivacy } from './privacy/controls.mjs'
import { financialStatus, linkFinancialEffect } from './financial-operation-status.mjs'
import { checkPassword, hash, normalizeEmail, passwordHash, random } from './privacy/tokens.mjs'
import { mobileBearerToken, mobileBundledRequest } from './mobile-auth.mjs'

const cookie = (req, key) => req.cookies.get(key)?.value || ''
const roles = ['artist', 'studio', 'collector']
const MiB = 1024 * 1024
const isDemo = (network) => network !== 'public'
export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export async function throttle(req, category, max = 120, subject) {
  const addr = subject || req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',').at(-1) || 'local'
  const [{ hits }] = await transaction((sql) =>
    sql(
      `insert into attempts values ($1,1,now()+interval '5 minutes')
    on conflict(bucket) do update set hits=case when attempts.expires<now() then 1 else attempts.hits+1 end,
    expires=case when attempts.expires<now() then now()+interval '5 minutes' else attempts.expires end returning hits`,
      // Bound the cardinality of short-lived counters even across changing IPs.
      [category + ':' + hash(addr).slice(0, 4)],
    ),
  )
  if (hits > max) throw new Problem('Please wait a few minutes before trying again.', 429)
}
async function authenticate(a) {
  const email = normalizeEmail(a.email)
  if (a.type === 'register') return { email, password: await passwordHash(a.password) }
  const [account] = await transaction((sql) =>
    sql('select id,password_hash from accounts where email=$1', [email]),
  )
  await checkPassword(a.password, account?.password_hash)
  return { actor: account.id, password: account.password_hash }
}
async function session(sql, req, onlyDemo = false) {
  const bearer = mobileBearerToken(req)
  if (bearer) {
    const h = hash(bearer)
    const [record] = await sql(
      `select * from sessions where token_hash=$1 and expires>now()
      ${onlyDemo ? "and network<>'public'" : ''}
      order by (network='public') desc limit 1`,
      [h],
    )
    if (record) return record
    if (onlyDemo) return undefined
  }
  const demo = hash(cookie(req, 'bp_demo'))
  const user = onlyDemo ? '' : hash(cookie(req, 'bp_user'))
  const [record] = await sql(
    `select * from sessions where ((network<>'public' and token_hash=$1) or (network='public' and token_hash=$2)) and expires>now()
    order by (network='public') desc limit 1`,
    [demo, user],
  )
  return record
}

// A hint for the current cookie only, never a substitute for authentication.
const viewerKey = (rec) => hash(JSON.stringify([rec.token_hash, rec.network, rec.actor]))

// Account/device changes, deliveries, and reminders becoming due can all change
// the projection without writing any domain records. Read only this viewer's
// metadata. Periodically re-evaluate time-based views (e.g. expiring offers).
async function refreshStamp(sql, rec, member, version) {
  const [meta] = await sql(
    `select
       (select count(*) from sessions where network=$1 and actor=$2 and expires>now()) as devices,
       ($1='public' and exists(select 1 from evaluation_owner)) as claimed,
       coalesce((select version from notification_preferences where network=$1 and actor=$2),0) as prefs,
       (select sum(hashtextextended(concat_ws(':',id,status,seen,due_at,due_at<=now(),attempted_at),0))::text
        from notification_events where network=$1 and actor=$2) as events`,
    [rec.network, rec.actor],
  )
  const viewer = viewerKey(rec)
  const stamp = hash(JSON.stringify([
    viewer, String(version), meta, member?.email_verified_at, member?.deletion_requested_at,
    isAdmin(member), Math.floor(Date.now() / 300000),
  ]))
  return { viewer, stamp }
}

async function createSession(sql, network, actor, cookies) {
  const token = random()
  cookies[network === 'public' ? 'bp_user' : 'bp_demo'] = token
  if (!isDemo(network)) {
    // The account row is locked by the caller. Keep eight devices per member.
    await sql(
      `delete from sessions where token_hash in (
      select token_hash from sessions where network='public' and actor=$1 order by expires desc offset 7
    )`,
      [actor],
    )
  }
  await sql('insert into sessions(token_hash,network,actor) values ($1,$2,$3)', [hash(token), network, actor])
  return { token_hash: hash(token), network, actor }
}
async function createNetwork(sql, id) {
  if (isDemo(id)) {
    await sql('select pg_advisory_xact_lock(7272742)')
    const [usage] = await sql("select count(*) as demos from networks where id<>'public'")
    if (Number(usage.demos) >= 500) throw new Problem('Demo capacity reached. Please try again later.', 429)
  }
  await createNetworkState(sql, id, await seed({ demo: id !== 'public' }))
}

async function checkPhotoQuota(sql, network, actor, bytes) {
  // Serialize quota checks with the media insert across separate application instances.
  await sql('select pg_advisory_xact_lock(7272743)')
  const [usage] = await sql(
    `select count(*) as photos, sum(bytes) as total,
    sum(bytes) filter (where network=$1 and owner_id=$2) as owned
    from (select network,owner_id,octet_length(content) as bytes from media
      union all select network,owner_id,octet_length(content) from private_files where kind='receipt') photos
    where (network='public')=($1='public')`,
    [network, actor],
  )
  const demo = isDemo(network)
  if (bytes > 3 * MiB || Number(usage.owned) + bytes > (demo ? 16 : 64) * MiB)
    throw new Problem('Photo storage limit reached. Try a smaller image.', 413)
  if (Number(usage.photos) >= 3000 || Number(usage.total) + bytes > (demo ? 64 : 256) * MiB)
    throw new Problem('Photo storage is full for this evaluation.', 413)
}

export async function handle(req, a, file) {
  try {
    const { delivery, ...response } = await perform(req, a, file)
    if (delivery) {
      const { status } = await sendAccountEmail(delivery)
      if (status !== 'accepted' && delivery.kind === 'verification')
        response.result.message = 'Email delivery failed. Try again later.'
    }
    return response
  } catch (e) {
    if (e instanceof StorageError) throw new Problem(e.message, e.status)
    if (e.constructor === Error && !e.code) throw new Problem(e.message, a.type === 'login' ? 401 : 400)
    throw e
  }
}

async function perform(req, a, file) {
  const auth = ['register', 'login'].includes(a.type)
  const security = a.type.startsWith('account.')
  const demoSwitch = a.type === 'demo'
  const bootstrap = a.type === 'open'
  if (auth || demoSwitch || file) await throttle(req, auth ? 'auth' : file ? 'upload' : 'demo', auth ? 30 : 75)
  if (security) await throttle(req, 'account', 30)
  if (a.type === 'account.recover' || a.type === 'account.verification') await throttle(req, 'codes', 6)
  if (a.type === 'account.recover') await throttle(req, 'mailbox', 3, normalizeEmail(a.email))
  if (a.type === 'login') await throttle(req, 'login', 20, normalizeEmail(a.email))
  if (a.type === 'assistant.ask') {
    await throttle(req, 'assistant', 20)
    let priorSummary = null
    await transaction(async (sql) => {
      const current = await session(sql, req)
      if (!current || current.actor !== a.actor) throw new Problem('Sign in again.', 401)
      const s = await loadNetwork(sql, current.network, { actor: current.actor, action: a })
      const me = s?.users.find((u) => u.id === current.actor)
      if (!me || me.role !== 'artist' || hidden(s, 'user', current.actor))
        throw new Problem('Artist access required.', 403)
      priorSummary = sanitizedPrior(s, me, a)
    })
    await prepareAssistant(a, priorSummary)
  }
  const account = auth ? await authenticate(a) : null
  let content
  if (file) {
    const uploader = await transaction((sql) => session(sql, req))
    if (!uploader || uploader.actor !== a.actor) throw new Problem('Reload and sign in before uploading.', 401)
    if (
      !['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/heic'].includes(file.type) ||
      file.size > 3200000
    )
      throw new Problem('Please choose a supported image under 3 MB.')
    try {
      const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 24000000 }).rotate()
      const encode = (width, height, options) => image.clone()
        .resize({ width, height, fit: 'inside', withoutEnlargement: true })
        .webp(options).toBuffer()
      // Artwork is still a normal protected photo. Keep PNG line work and
      // transparency lossless where possible, within the same storage quota.
      if (a.purpose === 'artwork') {
        content = await encode(4096, 4096, file.type === 'image/png' ? { lossless: true } : { quality: 94 })
        if (content.length > 3 * MiB) content = await encode(2560, 2560, { quality: 88 })
      } else {
        content = await encode(1800, 2000, { quality: 88 })
      }
    } catch {
      throw new Problem('Could not read that photo. Try a JPEG or PNG.')
    }
  }
  return transaction(async (sql) => {
    const cookies = {}
    let rec = await session(sql, req)
    // A delayed form (including a demo with the same role) must not apply
    // under a different session after another tab changed the cookies.
    const expected = req.headers.get('x-backpiece-viewer')
    if (!bootstrap && expected && (!rec || expected !== viewerKey(rec)))
      throw new Problem('Your account changed. Please try again.', 409)
    if (demoSwitch) {
      // A role change updates this live demo session in place. Clearing the
      // unrelated web cookie would signal mobileRevoke to the bundled client.
      const bearer = mobileBundledRequest(req.headers) && mobileBearerToken(req)
      const keepDemo = bearer && rec && isDemo(rec.network) && rec.token_hash === hash(bearer)
      if (!roles.includes(a.role)) throw new Problem('Choose a demo role.')
      const retiring = new Set()
      if (rec?.network === 'public') {
        if (bearer && rec.token_hash === hash(bearer)) retiring.add(rec.token_hash)
        const webUser = cookie(req, 'bp_user')
        if (webUser) retiring.add(hash(webUser))
        for (const tokenHash of retiring) {
          await revokeAppleSessions(sql, [tokenHash])
          await sql('delete from sessions where token_hash=$1 and network=$2', [tokenHash, 'public'])
        }
        rec = await session(sql, req, true)
      } else {
        const publicSession = hash(cookie(req, 'bp_user'))
        await revokeAppleSessions(sql, [publicSession])
        await sql('delete from sessions where token_hash=$1 and network=$2', [publicSession, 'public'])
      }
      if (!keepDemo) cookies.bp_user = ''
    }
    if (auth) {
      const [exists] = await sql("select id from networks where id='public'")
      if (!exists) await createNetwork(sql, 'public')
      rec = { network: 'public', actor: account.actor }
    } else if (!rec) {
      if (!bootstrap && !demoSwitch) throw new Problem('Session expired. Reload to continue.', 401)
      const id = uid()
      await sql('delete from sessions where expires<now()')
      await sql(
        "delete from networks n where n.id<>'public' and n.updated<now()-interval '30 days' and not exists (select 1 from sessions where network=n.id)",
      )
      await sql('delete from attempts where expires<now()')
      await createNetwork(sql, id)
      rec = await createSession(sql, id, 'collector', cookies)
    }
    const demo = rec.network !== 'public'
    if (demoSwitch && !demo) throw new Problem('Unavailable.')
    let member
    if (!demo && rec.actor) {
      member = await getAccount(sql, rec.actor, !bootstrap)
      // A concurrent password change must invalidate even an in-flight old login.
      if (auth ? member.password_hash !== account.password : !bootstrap && (await session(sql, req))?.token_hash !== rec.token_hash)
        throw new Problem('Please sign in again.', 401)
    }
    // Sample BEFORE the domain snapshot. Under READ COMMITTED, a later sample
    // could acknowledge a concurrent commit that was never in this response.
    let version = await networkVersion(sql, rec.network)
    const prior = bootstrap && typeof a.since === 'string' && /^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(a.since) ? a.since : ''
    const refresh = bootstrap ? await refreshStamp(sql, rec, member, version) : null
    if (prior && prior.split('.')[0] === refresh.stamp)
      return { unchanged: true, revision: prior, cookies, result: {} }
    // Keep credentials and one-time codes out of domain locks, retry records and event capture.
    const action = auth || security || a.type.startsWith('notifications.')
      ? { type: a.type, handle: a.type === 'register' ? a.handle : undefined } : a
    const s = await loadNetwork(sql, rec.network, { actor: rec.actor, action })
    if (!s) throw new Problem('Please sign in again.', 401)
    if (a.type === 'register') {
      const user = register(s, a)
      await insertAccount(sql, user.id, account, a)
      rec.actor = user.id
      member = await getAccount(sql, rec.actor, true)
    }
    if (auth) {
      const retiring = hash(cookie(req, 'bp_user'))
      await revokeAppleSessions(sql, [retiring])
      await sql("delete from sessions where token_hash=$1 and network='public'", [retiring])
      rec = await createSession(sql, 'public', rec.actor, cookies)
    }
    if (demoSwitch) {
      rec.actor = a.role
      await revokeAppleSessions(sql, [rec.token_hash])
      await sql('update sessions set actor=$1 where token_hash=$2', [a.role, rec.token_hash])
    }
    const me = s.users.find((u) => u.id === rec.actor)
    if (!me) throw new Problem('Please sign in again.', 401)
    const admin = () => demo ? me.id === 'studio' : isAdmin(member) && !hidden(s, 'user', me.id)
    const ctx = { sql, network: rec.network, demo, admin: admin(), mail: accountEmailEnabled() }
    let result = auth || demoSwitch ? { role: me.role } : {}
    if (!bootstrap && !demoSwitch && !auth) {
      if (a.actor !== me.id) throw new Problem('Your account changed. Reload to continue.', 409)
      if (a.type === 'client.operationStatus') {
        const key = typeof a.requestId === 'string' ? a.requestId.trim() : ''
        if (!key || key.length > 256) throw new Problem('Invalid request identifier.', 400)
        result = await financialStatus(sql, rec.network, me.id, s, key)
      } else if (security) {
        result = await actAccount(s, me, a, ctx, member, rec)
        if (!demo) member = await getAccount(sql, me.id)
        if (a.type === 'account.password') rec = await createSession(sql, 'public', me.id, cookies)
      } else if (a.type === 'privacy.completeDeletion') {
        result = await completeDeletionReview(s, me, a, ctx)
      } else if (a.type.startsWith('privacy.')) {
        result = actPrivacy(s, me, a, ctx, () => protectView(s, me, view(s, me, ctx)))
      } else {
        guardAction(s, me, a)
        if (file) {
          await checkPhotoQuota(sql, rec.network, me.id, content.length)
          const id = uid(), src = `/api/media/${id}`
          const receipt = a.purpose === 'receipt'
          await sql(receipt
            ? "insert into private_files(id, network, owner_id, content, kind) values ($1,$2,$3,$4,'receipt')"
            : 'insert into media(id, network, owner_id, content) values ($1,$2,$3,$4)', [id, rec.network, me.id, content])
          s.uploads.push({
            id,
            src,
            owner: me.id,
            purpose: receipt ? 'receipt' : 'photo',
            publicApproved: receipt ? undefined : false,
          })
          result = { src }
        } else if (a.type.startsWith('notifications.')) {
          result = await actNotifications(s, me, a, ctx, rec.token_hash) || {}
        } else {
          const before = notificationSnapshot(s)
          result = await mutate(s, me, a, ctx) || {}
          if (a.type === 'create') (s.mediaConsents ??= []).push({ id: result.id, owner: me.id, audience: a.privacy, created: now() })
          await syncNotifications(s, me, a, before, ctx)
        }
      }
    }
    if (!bootstrap && !demoSwitch && a.type !== 'login' && a.type !== 'client.operationStatus') {
      if (await saveNetwork(sql, rec.network, s)) {
        version++
        await linkFinancialEffect(sql, rec.network, rec.actor, s, a, result)
      }
    }
    const { viewer, stamp } = refresh || await refreshStamp(sql, rec, member, version)
    const delivery = ctx.delivery
    delete ctx.delivery
    ctx.admin = admin()
    const data = view(s, me, ctx)
    await viewNotifications(s, me, ctx, data, rec.token_hash)
    const canonical = demo ? await canonicalDemoSeed() : null
    const state = { ...projectPublicShare(s, protectView(s, me, data), demo, canonical), demo, privacy: viewPrivacy(s, me, ctx),
      financialAccount: hash(JSON.stringify([rec.network, me.id])),
      account: await accountView(sql, member, ctx) }
    // An unrelated member's private write can advance the network counter.
    // Do not send or replace a projection that hasn't changed for this viewer.
    const projection = hash(viewer + JSON.stringify(state))
    const revision = `${stamp}.${projection}`
    if (prior && prior.split('.')[1] === projection)
      return { unchanged: true, revision, cookies, result }
    return { state, result, cookies, delivery, viewer, revision }
  })
}

export async function getMedia(req, id) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)) return
  return transaction(async (sql) => {
    const rec = await session(sql, req)
    if (!rec) return
    const s = await loadNetwork(sql, rec.network)
    if (!s) return
    const me = s.users.find((u) => u.id === rec.actor)
    const file = s.uploads.find((f) => f.id === id)
    if (!file || !me) return
    if (file.owner !== me.id) {
      if (file.purpose === 'receipt' || !canViewProfile(s, me.id, file.owner) || !canPublishMedia(s, file.owner, file.src)) return
      const ctx = { sql, network: rec.network, demo: isDemo(rec.network) }
      if (!mediaVisible(protectView(s, me, view(s, me, ctx)), file.src)) return
    }
    const [media] = await sql(file.purpose === 'receipt'
      ? "select content from private_files where network=$1 and id=$2 and owner_id=$3 and kind='receipt'"
      : 'select content from media where network=$1 and id=$2 and owner_id=$3', [rec.network, id, file.owner])
    return media?.content
  })
}
