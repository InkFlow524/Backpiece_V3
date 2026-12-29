import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { transaction } from './db.mjs'
import { mutate, register, seed, view, mediaVisible } from './network.mjs'
import { uid } from './common.mjs'

const derive = promisify(scrypt)
const hash = (x) => createHash('sha256').update(x).digest('hex')
const random = () => randomBytes(32).toString('hex')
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

export async function throttle(req, category, max = 120) {
  const addr = req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',').at(-1) || 'local'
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
  const email = String(a.email || '')
    .trim()
    .toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254)
    throw new Problem('Enter a valid email address.')
  if (typeof a.password !== 'string' || a.password.length < 10 || a.password.length > 128)
    throw new Problem('Use 10–128 characters for your password.')
  const [account] = await transaction((sql) =>
    sql('select id,password_hash from accounts where email=$1', [email]),
  )
  const [salt, expected] = account?.password_hash.split(':') || [random(), random()]
  const key = await derive(a.password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  if (a.type === 'login') {
    if (!timingSafeEqual(key, Buffer.from(expected, 'hex')) || !account)
      throw new Problem('Check your email and password.', 401)
    return { actor: account.id }
  }
  if (account) throw new Problem('That email is already registered. Sign in instead.')
  return { email, password: `${salt}:${key.toString('hex')}` }
}
async function session(sql, req, onlyDemo = false) {
  const demo = hash(cookie(req, 'bp_demo'))
  const user = onlyDemo ? '' : hash(cookie(req, 'bp_user'))
  const [record] = await sql(
    `select * from sessions where ((network<>'public' and token_hash=$1) or (network='public' and token_hash=$2)) and expires>now()
    order by (network='public') desc limit 1`,
    [demo, user],
  )
  return record
}
async function createSession(sql, network, actor, cookies) {
  const token = random()
  cookies[network === 'public' ? 'bp_user' : 'bp_demo'] = token
  if (!isDemo(network)) {
    // The public network row is locked by the caller. Keep eight devices per member.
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
  const s = await seed()
  await sql('insert into networks(id,body) values ($1,$2) on conflict do nothing', [id, JSON.stringify(s)])
}

async function checkPhotoQuota(sql, network, actor, bytes) {
  // Serialize quota checks with the media insert across separate application instances.
  await sql('select pg_advisory_xact_lock(7272743)')
  const [usage] = await sql(
    `select count(*) as photos, sum(octet_length(content)) as total,
    sum(octet_length(content)) filter (where network=$1 and owner_id=$2) as owned
    from media where (network='public')=($1='public')`,
    [network, actor],
  )
  const demo = isDemo(network)
  if (bytes > 3 * MiB || Number(usage.owned) + bytes > (demo ? 16 : 64) * MiB)
    throw new Problem('Photo storage limit reached. Try a smaller image.', 413)
  if (Number(usage.photos) >= 3000 || Number(usage.total) + bytes > (demo ? 64 : 256) * MiB)
    throw new Problem('Photo storage is full for this evaluation.', 413)
}

export async function handle(req, a, file) {
  const auth = ['register', 'login'].includes(a.type)
  const demoSwitch = a.type === 'demo'
  const bootstrap = a.type === 'open'
  const cookies = {}
  if (auth || demoSwitch || file) await throttle(req, auth ? 'auth' : file ? 'upload' : 'demo', auth ? 30 : 75)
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
      content = await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 24000000 })
        .rotate()
        .resize({ width: 1800, height: 2000, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 88 })
        .toBuffer()
    } catch {
      throw new Problem('Could not read that photo. Try a JPEG or PNG.')
    }
  }
  return transaction(async (sql) => {
    let rec = await session(sql, req, demoSwitch)
    if (demoSwitch) {
      if (!roles.includes(a.role)) throw new Problem('Choose a demo role.')
      await sql('delete from sessions where token_hash=$1 and network=$2', [
        hash(cookie(req, 'bp_user')),
        'public',
      ])
      cookies.bp_user = ''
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
    const [row] = await sql(
      bootstrap ? 'select body from networks where id=$1' : 'select body from networks where id=$1 for update',
      [rec.network],
    )
    const s = row.body
    if (a.type === 'register') {
      const [capacity] = await sql('select count(*) as members from accounts')
      if (Number(capacity.members) >= 250) throw new Problem('The evaluation is full. Please use demo mode.', 429)
      let user
      try {
        user = register(s, a)
      } catch (e) {
        throw new Problem(e.message)
      }
      const added = await sql(
        'insert into accounts(id,email,password_hash) values ($1,$2,$3) on conflict do nothing returning id',
        [user.id, account.email, account.password],
      )
      if (!added.length) throw new Problem('That email is already registered.')
      rec.actor = user.id
    }
    if (auth) {
      await sql("delete from sessions where token_hash=$1 and network='public'", [hash(cookie(req, 'bp_user'))])
      rec = await createSession(sql, 'public', rec.actor, cookies)
    }
    if (demoSwitch) {
      rec.actor = a.role
      await sql('update sessions set actor=$1 where token_hash=$2', [a.role, rec.token_hash])
    }
    const me = s.users.find((u) => u.id === rec.actor)
    if (!me) throw new Problem('Please sign in again.', 401)
    let result = {}
    if (!bootstrap && !demoSwitch && !auth) {
      if (a.actor !== me.id) throw new Problem('Your account changed. Reload to continue.', 409)
      if (file) {
        if (s.uploads.filter((u) => u.owner === me.id).length >= 150)
          throw new Problem('This evaluation account has reached its photo limit.')
        await checkPhotoQuota(sql, rec.network, me.id, content.length)
        const id = uid(),
          src = `/api/media/${id}`
        await sql('insert into media values ($1,$2,$3,$4)', [id, rec.network, me.id, content])
        s.uploads.push({ id, src, owner: me.id })
        result = { src }
      } else {
        try {
          result = mutate(s, me, a) || {}
        } catch (e) {
          if (e.constructor === Error) throw new Problem(e.message)
          throw e
        }
      }
    }
    if (!bootstrap && !demoSwitch && a.type !== 'login') {
      const body = JSON.stringify(s)
      if (Buffer.byteLength(body) > (demo ? 256 * 1024 : 2 * MiB))
        throw new Problem('This evaluation network has reached its data limit.', 413)
      await sql('update networks set body=$2,updated=now() where id=$1', [rec.network, body])
    }
    return { state: { ...view(s, me), demo }, result, cookies }
  })
}

export async function getMedia(req, id) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)) return
  return transaction(async (sql) => {
    const rec = await session(sql, req)
    if (!rec) return
    const [row] = await sql('select body from networks where id=$1', [rec.network])
    const s = row.body,
      me = s.users.find((u) => u.id === rec.actor)
    const file = s.uploads.find((f) => f.id === id)
    if (!file || !me || (file.owner !== me.id && !mediaVisible(view(s, me), file.src))) return
    const [media] = await sql('select content from media where network=$1 and id=$2', [rec.network, id])
    return media?.content
  })
}
