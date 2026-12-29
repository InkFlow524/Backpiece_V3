import assert from 'node:assert/strict'
import test from 'node:test'
import { assertPublishableText } from '../lib/privacy/ugc-filter.mjs'
import { actSocial } from '../lib/social.mjs'
import { seed } from '../lib/network.mjs'

test('publish gate blocks severe harassment phrases before UGC is stored', () => {
  assert.throws(() => assertPublishableText('please kys'), /isn't allowed/)
  assert.throws(() => assertPublishableText('KILL YOURSELF'), /isn't allowed/)
  assert.doesNotThrow(() => assertPublishableText('Beautiful linework'))
})

test('comments and messages reject blocked text server-side', async () => {
  const s = await seed({ demo: true })
  const me = s.users.find((u) => u.id === 'collector')
  const artist = s.users.find((u) => u.id === 'artist')
  const post = s.posts.find((p) => p.author === artist.id && p.comments)
  assert.throws(
    () => actSocial(s, me, { type: 'comment', id: post.id, text: 'kys' }),
    /isn't allowed/,
  )
  assert.throws(
    () => actSocial(s, me, { type: 'send', user: artist.id, text: 'kill yourself' }),
    /isn't allowed/,
  )
  const before = post.comments.length
  actSocial(s, me, { type: 'comment', id: post.id, text: 'Love this piece' })
  assert.equal(post.comments.length, before + 1)
})