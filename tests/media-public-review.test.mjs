import assert from 'node:assert/strict'
import { test } from 'node:test'
import { transaction } from '../lib/db.mjs'
import { handle } from '../lib/session.mjs'
import { issueInvite } from '../lib/privacy/tokens.mjs'
import { published } from '../lib/public.mjs'
import { publicProjection } from '../lib/privacy.mjs'
import { readFile } from 'node:fs/promises'

const dir = `memory://media-review-${crypto.randomUUID()}`
process.env.BACKPIECE_DB = dir

test('member uploads stay off public feed until moderator approval', async () => {
  const cookies = {}
  const req = { cookies: { get: (k) => ({ value: cookies[k] }) }, headers: new Headers() }
  const email = 'artist@example.invalid'
  const invite = await transaction((sql) => issueInvite(sql, email))
  const reg = await handle(req, {
    type: 'register',
    role: 'artist',
    name: 'Painter',
    handle: 'painterx',
    email,
    password: 'SecretPass1!',
    adult: 'yes',
    invite: invite.token,
  })
  Object.assign(cookies, reg.cookies)
  const artist = reg.state.me
  const modCookies = {}
  const modReq = { cookies: { get: (k) => ({ value: modCookies[k] }) }, headers: new Headers() }
  const modEmail = 'mod@example.invalid'
  const modInvite = await transaction((sql) => issueInvite(sql, modEmail))
  const modReg = await handle(modReq, {
    type: 'register',
    role: 'studio',
    name: 'Mod',
    handle: 'moduserx',
    email: modEmail,
    password: 'SecretPass1!',
    adult: 'yes',
    invite: modInvite.token,
  })
  Object.assign(modCookies, modReg.cookies)
  process.env.BACKPIECE_ADMIN_IDS = modReg.state.me
  const file = new File([await import('node:fs/promises').then((m) => m.readFile('public/art/relic.webp'))], 'x.webp', { type: 'image/webp' })
  const up = await handle(req, { actor: artist, type: 'upload', purpose: 'photo' }, file)
  const src = up.result.src
  const { id } = (await handle(req, {
    actor: artist,
    type: 'create',
    kind: 'work',
    image: src,
    title: 'Pending piece',
    style: 'Linework',
    placement: 'Arm',
    consent: true,
    privacy: 'public',
  })).result
  const open1 = await handle(req, { actor: artist, type: 'open' })
  assert.ok(!publicProjection(open1.state).posts.some((p) => p.id === id))
  assert.equal(await published('post', id), null)
  const modOpen = await handle(modReq, { actor: modReg.state.me, type: 'open' })
  const review = modOpen.state.privacy.mediaQueue[0]
  assert.ok(review, 'moderator media queue')
  await handle(modReq, { actor: modReg.state.me, type: 'privacy.reviewMedia', id: review.id, decision: 'approved' })
  assert.ok((await published('post', id))?.post)
})

test('profile avatar stays off public links until moderator approval', async () => {
  const cookies = {}
  const req = { cookies: { get: (k) => ({ value: cookies[k] }) }, headers: new Headers() }
  const email = 'face@example.invalid'
  const invite = await transaction((sql) => issueInvite(sql, email))
  const reg = await handle(req, {
    type: 'register',
    role: 'artist',
    name: 'Face',
    handle: 'facex',
    email,
    password: 'SecretPass1!',
    adult: 'yes',
    invite: invite.token,
  })
  Object.assign(cookies, reg.cookies)
  const artist = reg.state.me
  const file = new File([await import('node:fs/promises').then((m) => m.readFile('public/art/relic.webp'))], 'a.webp', { type: 'image/webp' })
  const up = await handle(req, { actor: artist, type: 'upload', purpose: 'photo' }, file)
  await handle(req, {
    actor: artist,
    type: 'editProfile',
    name: 'Face',
    handle: 'facex',
    rate: 180,
    avatar: up.result.src,
  })
  let pub = await published('profile', 'facex')
  assert.equal(pub?.owner?.avatar, '')
  const modCookies = {}
  const modReq = { cookies: { get: (k) => ({ value: modCookies[k] }) }, headers: new Headers() }
  const modInvite = await transaction((sql) => issueInvite(sql, 'mod2@example.invalid'))
  const modReg = await handle(modReq, {
    type: 'register',
    role: 'studio',
    name: 'Mod2',
    handle: 'mod2user',
    email: 'mod2@example.invalid',
    password: 'SecretPass1!',
    adult: 'yes',
    invite: modInvite.token,
  })
  Object.assign(modCookies, modReg.cookies)
  process.env.BACKPIECE_ADMIN_IDS = modReg.state.me
  const modOpen = await handle(modReq, { actor: modReg.state.me, type: 'open' })
  const review = modOpen.state.privacy.mediaQueue.find((r) => r.owner === artist)
  assert.ok(review)
  await handle(modReq, { actor: modReg.state.me, type: 'privacy.reviewMedia', id: review.id, decision: 'approved' })
  pub = await published('profile', 'facex')
  assert.equal(pub?.owner?.avatar, up.result.src)
})

test('demo public posts await studio photo approval before anonymous visibility', async () => {
  const cookies = {}
  const req = { cookies: { get: (k) => ({ value: cookies[k] }) }, headers: new Headers() }
  const opened = await handle(req, { type: 'open' })
  Object.assign(cookies, opened.cookies)
  await handle(req, { type: 'demo', role: 'artist', actor: 'artist' })
  const bytes = await readFile('public/art/relic.webp')
  const file = new File([bytes], 'demo.webp', { type: 'image/webp' })
  const up = await handle(req, { actor: 'artist', type: 'upload', purpose: 'photo' }, file)
  const created = await handle(req, {
    actor: 'artist',
    type: 'create',
    kind: 'work',
    image: up.result.src,
    title: 'Studio gate',
    style: 'Linework',
    placement: 'Arm',
    consent: true,
    privacy: 'public',
  })
  const artistView = await handle(req, { actor: 'artist', type: 'open' })
  assert.ok(artistView.state.posts.some((p) => p.id === created.result.id))
  assert.ok(!publicProjection(artistView.state).posts.some((p) => p.id === created.result.id))
  await handle(req, { type: 'demo', role: 'studio', actor: 'studio' })
  const studioOpen = await handle(req, { actor: 'studio', type: 'open' })
  const review = studioOpen.state.privacy.mediaQueue?.[0]
  assert.ok(review, 'demo studio sees public photo queue')
  await handle(req, { actor: 'studio', type: 'privacy.reviewMedia', id: review.id, decision: 'approved' })
  const collectorView = await handle(req, { actor: 'collector', type: 'open' })
  assert.ok(collectorView.state.posts.some((p) => p.id === created.result.id))
})