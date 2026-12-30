import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  projectPublicShare,
  publicShareRoute,
  sharePostRoute,
  shareProfileRoute,
} from '../lib/share-public.mjs'
import { canonicalDemoSeed } from '../lib/catalog-identity.mjs'
import { catalogSharePublished } from '../lib/catalog-share.mjs'
import { published } from '../lib/public.mjs'
import { publicShareUrl } from '../lib/share-url.mjs'
import { seed, view } from '../lib/network.mjs'
import { protectView } from '../lib/privacy.mjs'
import { newUser } from '../lib/social.mjs'
import { uid } from '../lib/common.mjs'
import { transaction } from '../lib/db.mjs'
import { createNetworkState } from '../lib/storage/network.mjs'

async function project(s, demo, actorId) {
  const me = s.users.find((u) => u.id === actorId) || s.users[0]
  const ctx = { demo, network: demo ? 'demo' : 'public' }
  const canonical = demo ? await canonicalDemoSeed() : null
  return projectPublicShare(s, protectView(s, me, view(s, me, ctx)), demo, canonical)
}

async function resetLocalDb() {
  const pending = globalThis.backpieceLocal
  globalThis.backpieceLocal = undefined
  const db = pending && (await pending)
  if (db?.close) await db.close().catch(() => {})
}

test('bundled public share URLs use configured HTTPS or loopback API origin', () => {
  const url = publicShareUrl('http://127.0.0.1:3000', '/share/catalog/post/work1')
  assert.equal(url, 'http://127.0.0.1:3000/share/catalog/post/work1')
})

test('projected demo UI stamps immutable catalog share paths from seed ids', async () => {
  const s = await seed({ demo: true })
  const state = await project(s, true, 'artist')
  assert.equal(publicShareRoute(state, 'post/work1'), '/share/catalog/post/work1')
  assert.equal(publicShareRoute(state, 'profile/artist2'), '/share/catalog/profile/maravale')
  const uuid = uid()
  s.posts.push({
    id: uuid,
    author: 'artist',
    privacy: 'public',
    image: '/api/media/new',
    title: 'Demo only',
    likes: [],
    comments: [],
  })
  const denied = await project(
    { ...s, uploads: [{ src: '/api/media/new', owner: 'artist', purpose: 'artwork' }] },
    true,
    'artist',
  )
  assert.equal(publicShareRoute(denied, 'post/' + uuid), null)
})

test('legacy demo rows without user.synthetic still share via stable seed user id', async () => {
  const s = await seed({ demo: true })
  for (const u of s.users) delete u.synthetic
  const canonical = await canonicalDemoSeed()
  const state = await project(s, true, 'collector')
  assert.equal(publicShareRoute(state, 'profile/collector'), '/share/catalog/profile/alex.morgan')
  let profiles = 0
  let posts = 0
  for (const u of state.users) if (publicShareRoute(state, 'profile/' + u.id)) profiles++
  for (const p of state.posts) if (publicShareRoute(state, 'post/' + p.id)) posts++
  assert.equal(profiles, canonical.users.length)
  assert.equal(posts, canonical.posts.filter((p) => p.privacy === 'public').length)
})

test('renamed or swapped demo handles suppress share; catalog pages keep seed identity', async () => {
  const s = await seed({ demo: true })
  const collector = s.users.find((u) => u.id === 'collector')
  const artist = s.users.find((u) => u.id === 'artist')
  collector.handle = 'cedardemo'
  artist.handle = 'alex.morgan'
  const state = await project(s, true, 'collector')
  assert.equal(publicShareRoute(state, 'profile/collector'), null)
  assert.equal(publicShareRoute(state, 'profile/artist'), null)
  const alexCatalog = await published('profile', 'alex.morgan', { catalog: true })
  assert.equal(alexCatalog?.owner?.id, 'collector')
  assert.equal(alexCatalog?.owner?.name, 'Alex Morgan')
  assert.equal(await published('profile', 'cedardemo', { catalog: true }), null)
  const ren = await published('profile', 'ren.ito', { catalog: true })
  assert.equal(ren?.owner?.id, 'artist')
  const bridge = `/?join=1#profile/${alexCatalog.owner.id}`
  assert.equal(bridge, '/?join=1#profile/collector')
  assert.ok(!JSON.stringify(alexCatalog).includes('cedardemo'))
})

test('hidden catalog demo post loses share link', async () => {
  const s = await seed({ demo: true })
  s.moderation = [{ kind: 'post', target: 'work1', hidden: true }]
  const state = await project(s, true, 'artist')
  assert.equal(publicShareRoute(state, 'post/work1'), null)
})

test('approved registered post is shareable from projected state without uploads array', async () => {
  const s = await seed({ demo: false })
  const artist = newUser({ name: 'Alex Ink', role: 'artist', handle: 'alex.ink', location: 'Denver' })
  s.users.push(artist)
  const postId = uid()
  const src = '/api/media/' + uid()
  s.uploads.push({
    id: uid(),
    src,
    owner: artist.id,
    purpose: 'artwork',
    publicApproved: true,
    withdrawn: false,
  })
  s.posts.push({
    id: postId,
    author: artist.id,
    privacy: 'public',
    image: src,
    title: 'Healed piece',
    likes: [],
    comments: [],
  })
  const state = await project(s, false, artist.id)
  const client = { ...state, uploads: undefined }
  assert.equal(publicShareRoute(client, 'post/' + postId), '/share/post/' + postId)
  const pendingId = uid()
  s.posts.push({
    id: pendingId,
    author: artist.id,
    privacy: 'public',
    image: '/api/media/pending',
    title: 'Pending',
    likes: [],
    comments: [],
  })
  const pending = await project(s, false, artist.id)
  assert.equal(publicShareRoute(pending, 'post/' + pendingId), null)
})

test('handle collision: registered public profile and catalog personas stay separate', async () => {
  delete process.env.DATABASE_URL
  await resetLocalDb()
  process.env.BACKPIECE_DB = `memory://share-collision-${crypto.randomUUID()}`
  const registered = newUser({ name: 'Real Mara', role: 'collector', handle: 'maravale', location: 'NYC' })
  const publicState = await seed({ demo: false })
  publicState.users.push(registered)
  await transaction((sql) => createNetworkState(sql, 'public', publicState))

  const catalogPersona = await catalogSharePublished('profile', 'maravale')
  assert.equal(catalogPersona?.owner?.name, 'Mara Vale')
  assert.equal(shareProfileRoute(catalogPersona.owner), '/share/catalog/profile/maravale')

  const live = await published('profile', 'maravale')
  assert.equal(live?.owner?.name, 'Real Mara')
  assert.equal(shareProfileRoute(live.owner), '/share/profile/maravale')

  const catalogOnly = await published('profile', 'maravale', { catalog: true })
  assert.equal(catalogOnly?.owner?.name, 'Mara Vale')

  const work2 = await published('post', 'work2', { catalog: true })
  assert.equal(work2?.owner?.handle, 'maravale')
  assert.equal(shareProfileRoute(work2.owner), '/share/catalog/profile/maravale')
})

test('members-only registered handle does not fall back to catalog and has no projected share link', async () => {
  delete process.env.DATABASE_URL
  await resetLocalDb()
  process.env.BACKPIECE_DB = `memory://share-members-${crypto.randomUUID()}`
  const member = newUser({ name: 'Private Mara', role: 'collector', handle: 'maravale', location: 'NYC' })
  const publicState = await seed({ demo: false })
  publicState.users.push(member)
  publicState.privacySettings = [{ id: member.id, profile: 'members', inbox: 'everyone' }]
  await transaction((sql) => createNetworkState(sql, 'public', publicState))

  assert.equal(await published('profile', 'maravale'), null)
  const projected = await project(publicState, false, member.id)
  assert.equal(publicShareRoute(projected, 'profile/' + member.id), null)
})

test('catalog post work1 resolves on registered path when no registered duplicate id', async () => {
  delete process.env.DATABASE_URL
  await resetLocalDb()
  process.env.BACKPIECE_DB = `memory://share-route-${crypto.randomUUID()}`
  await transaction((sql) => sql('select 1'))
  const catalog = await catalogSharePublished('post', 'work1')
  assert.ok(catalog?.post?.synthetic)
  assert.equal(sharePostRoute(catalog.post), '/share/catalog/post/work1')
  const page = await published('post', 'work1')
  assert.equal(page?.post?.id, 'work1')
})