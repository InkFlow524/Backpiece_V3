import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveApiUrl } from '../lib/client-api.mjs'

test('resolveApiUrl leaves catalog paths local', () => {
  assert.equal(resolveApiUrl('/flash/x.webp'), '/flash/x.webp')
  globalThis.window = { __BACKPIECE_API_ORIGIN__: 'https://api.backpiece.app' }
  assert.equal(resolveApiUrl('/api/media/x'), 'https://api.backpiece.app/api/media/x')
  assert.equal(resolveApiUrl('/api'), 'https://api.backpiece.app/api')
  delete globalThis.window
})