import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePublicOrigin, publicShareUrl } from '../lib/share-url.mjs'

test('public share links use HTTPS outside loopback verification', () => {
  assert.equal(normalizePublicOrigin('http://app.backpiece.example'), 'https://app.backpiece.example')
  assert.equal(normalizePublicOrigin('https://backpiece.app'), 'https://backpiece.app')
  assert.equal(normalizePublicOrigin('http://127.0.0.1:49153'), 'http://127.0.0.1:49153')
  assert.equal(publicShareUrl('http://backpiece.app', '/share/post/abc'), 'https://backpiece.app/share/post/abc')
})