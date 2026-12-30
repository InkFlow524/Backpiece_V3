import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actSocial } from '../lib/social.mjs'
import { seed } from '../lib/network.mjs'
import { assertPublishableText } from '../lib/privacy/ugc-filter.mjs'
import { publicProjection } from '../lib/privacy.mjs'

test('blocked text never reaches social storage', async () => {
  const s = await seed({ demo: true })
  const me = s.users.find((u) => u.id === 'collector')
  const artist = s.users.find((u) => u.id === 'artist')
  const post = s.posts.find((p) => p.author === artist.id)
  assert.throws(() => actSocial(s, me, { type: 'comment', id: post.id, text: 'kys' }), /isn't allowed/)
  assert.throws(() => assertPublishableText('kill yourself'), /isn't allowed/)
})

test('hidden posts are excluded from public share projection', async () => {
  const s = await seed({ demo: true })
  const artist = s.users.find((u) => u.id === 'artist')
  const id = s.posts.find((p) => p.author === artist.id).id
  ;(s.moderation ??= []).push({ id: 'm1', kind: 'post', target: id, hidden: true })
  assert.ok(!publicProjection(s).posts.some((p) => p.id === id))
})