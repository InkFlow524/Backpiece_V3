import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mobileBearerToken, mobileRevoked, mobileSessionFromCookies } from '../lib/mobile-auth.mjs'
import { hash, random } from '../lib/privacy/tokens.mjs'

test('mobile bearer token parsing', () => {
  const token = random()
  assert.equal(mobileBearerToken({ headers: { get: (k) => (k === 'authorization' ? `Bearer ${token}` : '') } }), token)
  assert.equal(mobileBearerToken({ headers: { get: (k) => (k === 'x-backpiece-mobile-token' ? token : '') } }), token)
})

test('mobile session cookie mapping', () => {
  const token = random()
  assert.equal(mobileSessionFromCookies({ bp_user: token }), token)
  assert.equal(mobileSessionFromCookies({ bp_demo: token }), token)
  assert.equal(mobileRevoked({ bp_user: '' }), true)
  assert.equal(mobileRevoked({ bp_demo: '' }), true)
})

test('bearer hashes match session lookup shape', () => {
  const token = random()
  assert.equal(hash(token).length, 64)
})