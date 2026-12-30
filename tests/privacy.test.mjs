import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { transaction } from '../lib/db.mjs'
import { loadNetwork, saveNetwork } from '../lib/storage/network.mjs'
import { uid } from '../lib/common.mjs'
import { handle, getMedia, Problem } from '../lib/session.mjs'
import { published } from '../lib/public.mjs'
import { issueInvite, mailboxCode, ownerInvitation, random, hash } from '../lib/privacy/tokens.mjs'
import { createOwnerCommitment, ownerCommitmentMessage } from '../lib/privacy/owner-commitment.mjs'
import { createOwnerCommitmentSync, ownerCommitmentDigest } from '../lib/privacy/owner-commitment.node.mjs'

// A disposable store, even on a host with real deployment credentials.
const dir = await mkdtemp(join(tmpdir(), 'bp-privacy-'))
for (const key of ['DATABASE_URL', 'CURSOR_APP_ID', 'BACKPIECE_ADMIN_IDS', 'BACKPIECE_OWNER_INVITE',
  'NOTIFICATIONS_MODE', 'OPENAI_API_KEY', 'STRIPE_TEST_SECRET_KEY']) delete process.env[key]
process.env.BACKPIECE_DB = dir
const close = async () => {
  await (await globalThis.backpieceLocal)?.close()
  delete globalThis.backpieceLocal
}
after(async () => {
  await close()
  await rm(dir, { recursive: true, force: true })
})

function browser() {
  const cookies = {}
  const req = { headers: new Headers({ 'x-real-ip': crypto.randomUUID() }), cookies: { get: (name) => ({ value: cookies[name] }) } }
  let state
  async function act(type, fields = {}, file) {
    const response = await handle(req, { actor: state?.me, ...fields, type }, file)
    Object.assign(cookies, response.cookies)
    state = response.state
    assert.ok(!JSON.stringify(state).includes('password_hash'))
    return response.result
  }
  return {
    act, get state() { return state }, get id() { return state.me },
    media: (src) => getMedia(req, src.split('/').at(-1)),
    async upload(purpose) {
      const file = new File([await readFile('public/art/relic.webp')], 'sample.webp', { type: 'image/webp' })
      return (await act('upload', { purpose }, file)).src
    },
  }
}

function credentials(handle, role = 'collector') {
  return { name: handle, handle, role, email: `${handle}@example.invalid`, password: random(), adult: 'yes' }
}

function bootstrap(email) {
  const output = execFileSync(process.execPath, ['lib/privacy/bootstrap.mjs', email], { encoding: 'utf8' })
  process.env.BACKPIECE_OWNER_INVITE = output.match(/BACKPIECE_OWNER_INVITE=(\S+)/)[1]
  return output.trim().split('\n').at(-1)
}

async function register(credentials) {
  const b = browser()
  const { token } = await transaction((sql) => issueInvite(sql, credentials.email))
  await b.act('register', { ...credentials, invite: token })
  return b
}

test('only the designated one-time owner can bootstrap; independent registration survives a process restart', async () => {
  const owner = browser(), other = browser(), demo = browser()
  const first = credentials('first', 'studio'), tester = credentials('guest')
  await assert.rejects(owner.act('register', { ...first, admin: true }), Problem)
  const code = bootstrap(first.email)
  await assert.rejects(other.act('register', { ...tester, invite: code }), /invalid or expired/)
  await assert.rejects(owner.act('register', { ...first, adult: false, invite: code }), /18/)
  await owner.act('register', { ...first, invite: code })
  assert.equal(owner.state.account.admin, true)
  assert.equal(owner.state.account.verified, false)
  assert.equal(owner.state.users.length, 1)
  assert.equal(owner.state.posts.length, 0)
  assert.ok(!JSON.stringify(owner.state).includes(code))
  await assert.rejects(owner.act('account.owner', { current: first.password, invite: code }), /invalid or expired/)
  await demo.act('demo', { role: 'studio' })
  await assert.rejects(demo.act('account.invite', { email: tester.email, current: first.password }), /registered/)
  assert.ok(!demo.state.users.some((u) => u.id === owner.id))
  const fields = { email: tester.email, current: first.password }
  const revoked = await owner.act('account.invite', fields)
  await owner.act('account.revokeInvite', fields)
  await assert.rejects(other.act('register', { ...tester, invite: revoked.token }), /invalid or expired/)
  const { token } = await owner.act('account.invite', fields)
  assert.ok(!JSON.stringify(owner.state).includes(token))
  await assert.rejects(other.act('register', { ...credentials('wrong'), invite: token }), /invalid or expired/)
  await other.act('register', { ...tester, invite: token, admin: true })
  assert.equal(other.state.account.admin, false)
  assert.ok(!JSON.stringify(other.state).includes(first.email))
  await assert.rejects(other.act('account.invite', { ...fields, current: tester.password }), /Administrator/)
  await assert.rejects(other.act('register', { ...tester, handle: 'copy', invite: token }), /invalid or expired/)
  await other.act('privacy.settings', { profile: 'members', inbox: 'closed' })
  delete process.env.BACKPIECE_OWNER_INVITE
  await close()
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { transaction } from './lib/db.mjs'
    import assert from 'node:assert/strict'
    await transaction(async sql => {
      assert.equal((await sql('select * from evaluation_owner')).length, 1)
      assert.equal((await sql("select * from networks where structured and body='{}'::jsonb")).length, 2)
      assert.equal((await sql("select 1 from network_records where collection='privacySettings'")).length, 1)
    })
    await (await globalThis.backpieceLocal).close()
  `])
  await owner.act('open')
  assert.equal(owner.state.account.admin, true)
  await other.act('open')
  assert.equal(other.state.privacy.inbox, 'closed')
  await assert.rejects(owner.act('send', { user: other.id, text: 'hello' }), /unavailable/)
  assert.equal(await published('profile', tester.handle), null)
  await demo.act('open')
  assert.ok(demo.state.demo && demo.id === 'studio')
})

test('password rotation invalidates old sessions and keys without invalidating the current browser', async () => {
  const profile = credentials('rotation', 'artist')
  const a = await register(profile), b = browser()
  await b.act('login', profile)
  await assert.rejects(a.act('account.devices', { current: random() }), /password/)
  await a.act('account.devices', { current: profile.password })
  assert.equal(a.state.account.devices, 1)
  await b.act('open')
  assert.equal(b.state.demo, true)
  await b.act('login', profile)
  const { token } = await a.act('account.backup', { current: profile.password })
  const password = random()
  await a.act('account.password', { current: profile.password, password })
  await a.act('open')
  assert.equal(a.state.account.devices, 1)
  assert.equal(a.state.demo, false)
  await b.act('open')
  await assert.rejects(b.act('account.reset', { email: profile.email, password: random(), code: token }), /invalid/)
  await assert.rejects(b.act('login', profile), /password/)
  await b.act('login', { email: profile.email, password })
  assert.equal(a.id, b.id)
  await b.act('assistant.ask', { question: 'What did I earn today?' })
  assert.equal(b.state.business.history.length, 1)
  await assert.rejects(b.act('assistant.ask', { actor: 'artist', question: 'What did I earn today?' }), /Sign in/)
})

test('verification and recovery are single-use, account-bound and never exposed to previews or other users', async () => {
  const profile = credentials('recipient')
  const member = await register(profile), guest = browser(), second = browser()
  await guest.act('open')
  await second.act('login', profile)
  assert.equal(second.state.account.devices, 2)
  const preview = await member.act('account.verification')
  assert.match(preview.message, /off/)
  assert.equal(await transaction((sql) => mailboxCode(sql, 'recovery', profile.email)), null)
  const { token } = await transaction((sql) => mailboxCode(sql, 'verification', profile.email))
  const [entry] = await transaction((sql) => sql('select * from account_tokens where email=$1', [profile.email]))
  assert.equal(entry.token_hash, hash(token))
  const previewResult = await guest.act('notifications.preview', { kind: 'verification', channel: 'email' })
  assert.ok(!JSON.stringify([previewResult, guest.state, member.state]).includes(token))
  await assert.rejects(guest.act('account.verify', { code: token }), /registered/)
  await assert.rejects(guest.act('account.reset', { code: token, email: profile.email, password: random() }), /invalid/)
  await member.act('account.verify', { code: token })
  assert.equal(member.state.account.verified, true)
  await assert.rejects(member.act('account.verify', { code: token }), /invalid/)
  const recovery = await transaction((sql) => mailboxCode(sql, 'recovery', profile.email))
  await transaction((sql) => sql('update account_tokens set expires=now() where email=$1', [profile.email]))
  await assert.rejects(guest.act('account.reset', { code: recovery.token, email: profile.email, password: random() }), /invalid/)
  await assert.rejects(member.act('account.backup', { current: random() }), /password/)
  const backup = await member.act('account.backup', { current: profile.password })
  const password = random()
  await guest.act('account.reset', { email: profile.email, code: backup.token, password })
  assert.equal(guest.state.demo, true)
  await assert.rejects(guest.act('account.reset', { email: profile.email, code: backup.token, password: random() }), /invalid/)
  await assert.rejects(member.act('account.backup', { current: password }), /Session expired/)
  await second.act('open')
  assert.equal(second.state.demo, true)
  await assert.rejects(member.act('login', profile), /password/)
  await member.act('login', { email: profile.email, password })
  const next = await transaction((sql) => mailboxCode(sql, 'recovery', profile.email))
  await guest.act('account.reset', { code: next.token, email: profile.email, password: profile.password })
  await guest.act('login', profile)
  assert.equal(guest.state.account.verified, true)
})

test('private receipts, withdrawn media, moderation, blocking and deletion enforce server-side visibility', async () => {
  const artist = await register(credentials('painter', 'artist'))
  const viewer = await register(credentials('viewer'))
  const admin = await register(credentials('moderator'))
  process.env.BACKPIECE_ADMIN_IDS = admin.id
  const receipt = await artist.upload('receipt'), photo = await artist.upload()
  assert.ok(await artist.media(receipt))
  assert.equal(await viewer.media(receipt), undefined)
  assert.equal(await published('image', receipt.split('/').at(-1)), null)
  const post = { kind: 'work', image: photo, title: 'Iris', style: 'Linework', placement: 'Arm', consent: true, privacy: 'public' }
  await assert.rejects(artist.act('create', { ...post, image: receipt }), /receipt/)
  await assert.rejects(artist.act('create', { ...post, consent: 'yes' }), /permission/)
  const { id } = await artist.act('create', post)
  await admin.act('open')
  const review = admin.state.privacy.mediaQueue?.[0]
  assert.ok(review, 'expected public photo review queue')
  await admin.act('privacy.reviewMedia', { id: review.id, decision: 'approved' })
  assert.ok(await published('post', id))
  assert.ok(await viewer.media(photo))
  await viewer.act('privacy.report', { target: id, kind: 'post', reason: 'Review this post' })
  await admin.act('open')
  const decision = { id: admin.state.privacy.queue[0].id, status: 'hidden' }
  await assert.rejects(artist.act('privacy.moderate', decision), /Moderator/)
  await admin.act('privacy.moderate', decision)
  assert.equal(await viewer.media(photo), undefined)
  assert.equal(await published('post', id), null)
  await admin.act('privacy.moderate', { ...decision, status: 'restored' })
  await viewer.act('follow', { user: artist.id })
  await artist.act('send', { user: viewer.id, image: photo, text: 'Private' })
  await viewer.act('open')
  await assert.rejects(admin.act('privacy.report', { kind: 'message', target: viewer.state.messages[0].id, reason: 'No' }), /visible/)
  await viewer.act('privacy.block', { user: artist.id })
  assert.equal(viewer.state.messages.length, 0)
  assert.ok(!viewer.state.posts.some((p) => p.id === id))
  assert.equal(await viewer.media(photo), undefined)
  await assert.rejects(artist.act('send', { user: viewer.id, text: 'No' }), /unavailable/)
  await assert.rejects(viewer.act('comment', { id, text: 'No' }), /unavailable/)
  await viewer.act('privacy.unblock', { user: artist.id })
  assert.ok(await viewer.media(photo))
  await artist.act('privacy.withdraw', { id: photo.split('/').at(-1) })
  assert.equal(await viewer.media(photo), undefined)
  assert.ok(await artist.media(photo))
  assert.equal(await published('post', id), null)
  await assert.rejects(artist.act('visibility', { id, privacy: 'public' }), /unavailable/)
  await assert.rejects(artist.act('create', post), /withdrawn/)
  await assert.rejects(artist.act('send', { user: viewer.id, image: photo }), /withdrawn/)
  const deletion = credentials('retiring')
  const leaving = await register(deletion)
  await assert.rejects(leaving.act('account.delete', { current: random() }), /password/)
  await leaving.act('account.delete', { current: deletion.password })
  assert.equal(await published('profile', deletion.handle), null)
  await admin.act('open')
  await admin.act('privacy.reviewDeletion', { id: admin.state.privacy.deletions[0].id })
  await leaving.act('account.cancelDeletion', { current: deletion.password })
  assert.ok(await published('profile', deletion.handle))
})

test('media reports let moderators withdraw protected photos', async () => {
  const artist = await register(credentials('imgartist', 'artist'))
  const reporter = await register(credentials('imgview'))
  const admin = await register(credentials('imgmod', 'studio'))
  process.env.BACKPIECE_ADMIN_IDS = admin.id
  const photo = await artist.upload()
  const post = { kind: 'work', image: photo, title: 'Shield', style: 'Linework', placement: 'Arm', consent: true, privacy: 'public' }
  await artist.act('create', post)
  const mediaId = photo.split('/').at(-1)
  await admin.act('open')
  await admin.act('privacy.reviewMedia', { id: admin.state.privacy.mediaQueue[0].id, decision: 'approved' })
  await reporter.act('privacy.report', { kind: 'media', target: mediaId, reason: 'Remove this photo' })
  await admin.act('open')
  const report = admin.state.privacy.queue.find((r) => r.kind === 'media')
  await admin.act('privacy.moderate', { id: report.id, status: 'hidden' })
  await assert.rejects(artist.act('create', { ...post, title: 'Retry' }), /unavailable|withdrawn/i)
  assert.equal(await reporter.media(photo), undefined)
})

test('approved deletion erases the member account from the network', async () => {
  const admin = await register(credentials('erasemod', 'studio'))
  process.env.BACKPIECE_ADMIN_IDS = admin.id
  const deletion = credentials('eraseme')
  const leaving = await register(deletion)
  const handle = deletion.handle
  const ledgerProject = uid()
  await transaction(async (sql) => {
    const s = await loadNetwork(sql, 'public')
    const artist = s.users.find((u) => u.role === 'artist') || s.users[0]
    s.projects ??= []
    s.projects.push({
      id: ledgerProject,
      artist: artist.id,
      collector: leaving.id,
      title: 'Bookkeeping fixture',
      created: new Date().toISOString(),
      price: 500,
      deposit: 100,
      rate: 200,
      status: 'active',
      balance: 0,
      paid: 100,
      appointments: [],
      sessions: [],
      materials: [],
      timeline: [],
      ledger: [{ id: uid(), kind: 'deposit', amountCents: 10000, author: artist.id, method: 'cash' }],
    })
    await saveNetwork(sql, 'public', s)
  })
  await leaving.act('account.delete', { current: deletion.password })
  await admin.act('open')
  const req = admin.state.privacy.deletions.find((r) => r.owner === leaving.id)
  await admin.act('privacy.reviewDeletion', { id: req.id })
  await admin.act('privacy.completeDeletion', { id: req.id })
  assert.equal(await published('profile', handle), null)
  assert.equal(await published('profile', deletion.handle), null)
  await assert.rejects(
    leaving.act('login', { email: deletion.email, password: deletion.password }),
    /sign in|invalid|password/i,
  )
  await transaction(async (sql) => {
    const s = await loadNetwork(sql, 'public')
    const retained = s.projects.find((p) => p.id === ledgerProject)
    assert.ok(retained?.ledger?.length, 'project payment ledger retained after member erasure')
  })
})

test('an existing V2 member can log in without invitation and redeem a designated grant after migration', async () => {
  // Use a second isolated database, never modify the production schema or previous fixtures.
  await close()
  const subdir = await mkdtemp(join(dir, 'v2-'))
  process.env.BACKPIECE_DB = subdir
  const credentialsV2 = credentials('existing')
  const { PGlite } = await import('@electric-sql/pglite')
  const { seed, register: newMember } = await import('../lib/network.mjs')
  const { scryptSync } = await import('node:crypto')
  const sql = new PGlite(subdir)
  const legacy = await seed({ demo: false })
  const user = newMember(legacy, credentialsV2)
  const salt = random()
  const key = scryptSync(credentialsV2.password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  try {
    await sql.exec(await readFile('migrations/001_network.sql', 'utf8'))
    await sql.exec("create table schema_migrations(name text primary key); insert into schema_migrations values ('001_network.sql')")
    await sql.query("insert into networks(id,body) values ('public',$1)", [JSON.stringify(legacy)])
    await sql.query('insert into accounts(id,email,password_hash) values ($1,$2,$3)', [user.id, credentialsV2.email, `${salt}:${key.toString('hex')}`])
  } finally {
    await sql.close()
  }
  const invitation = bootstrap(credentialsV2.email)
  const member = browser()
  await member.act('login', credentialsV2)
  assert.equal(member.id, user.id)
  assert.equal(member.state.account.verified, false)
  assert.equal(member.state.account.admin, false)
  await assert.rejects(member.act('account.owner', { invite: invitation, current: random() }), /password/)
  await member.act('account.owner', { invite: invitation, current: credentialsV2.password })
  assert.equal(member.state.account.admin, true)
  await close()
  delete process.env.BACKPIECE_OWNER_INVITE
  process.env.BACKPIECE_DB = dir
})

test('browser and node owner commitments match server redemption', async () => {
  const email = 'designer@example.invalid'
  const code = random()
  const expiry = Math.floor(Date.now() / 1000) + 3600
  const msg = ownerCommitmentMessage(email, expiry, code)
  const nodeDigest = ownerCommitmentDigest(email, expiry, code)
  const webBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(msg))
  const webDigest = [...new Uint8Array(webBuf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  assert.equal(nodeDigest, webDigest)
  assert.equal(nodeDigest, hash(msg))
  process.env.BACKPIECE_OWNER_INVITE = `${expiry}:${nodeDigest}`
  assert.equal(ownerInvitation(email, code), true)
  const generated = await createOwnerCommitment(email)
  assert.match(generated.envLine, /^BACKPIECE_OWNER_INVITE=\d{10}:[a-f0-9]{64}$/)
  process.env.BACKPIECE_OWNER_INVITE = generated.setting
  assert.equal(ownerInvitation(generated.email, generated.code), true)
  const fromCli = createOwnerCommitmentSync(email)
  process.env.BACKPIECE_OWNER_INVITE = fromCli.setting
  assert.equal(ownerInvitation(fromCli.email, fromCli.code), true)
  delete process.env.BACKPIECE_OWNER_INVITE
})

test('host commitment without matching email or private code cannot appoint an owner', async () => {
  const email = 'solo@example.invalid'
  const { setting, digest, code } = createOwnerCommitmentSync(email)
  process.env.BACKPIECE_OWNER_INVITE = setting
  const impostor = browser()
  await assert.rejects(impostor.act('register', { ...credentials('solo2'), invite: digest, adult: 'yes' }), /invalid or expired/)
  await assert.rejects(
    impostor.act('register', { ...credentials('solo2', 'studio'), email: 'other@example.invalid', invite: code, adult: 'yes' }),
    /invalid or expired/,
  )
  delete process.env.BACKPIECE_OWNER_INVITE
  await assert.rejects(
    impostor.act('register', { ...credentials('solo', 'studio'), email, invite: code, adult: 'yes' }),
    /invalid or expired/,
  )
})

test('bootstrap missing, expired, malformed or copied from the server setting is not an invitation', () => {
  const email = 'operator@example.invalid', code = random()
  const expiry = Math.floor(Date.now() / 1000) - 1
  const digest = hash(`owner:v1:${email}:${expiry}:${code}`)
  for (const config of ['', 'invalid', `${expiry}:${digest}`]) {
    assert.equal(ownerInvitation(email, code, { BACKPIECE_OWNER_INVITE: config }), false)
    assert.equal(ownerInvitation(email, digest, { BACKPIECE_OWNER_INVITE: config }), false)
  }
})
