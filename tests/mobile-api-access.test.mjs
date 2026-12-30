import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiAccessOk, mobileBundledClient, mobileCorsHeaders } from '../lib/api-access.mjs'

function req(headers, host = 'fixture.backpiece.com') {
  return {
    headers: {
      get: (k) => headers[k.toLowerCase()] ?? null,
    },
    nextUrl: { protocol: 'https:' },
  }
}

test('mobile bundled client access and CORS', () => {
  const headers = {
    'x-backpiece': '1',
    'x-backpiece-client': 'mobile',
    origin: 'null',
    host: 'fixture.backpiece.com',
    'x-forwarded-proto': 'https',
  }
  assert.ok(mobileBundledClient({ get: (k) => headers[k] }))
  assert.ok(apiAccessOk(req(headers), { BACKPIECE_MOBILE_API_HOST: 'fixture.backpiece.com' }))
  const cors = mobileCorsHeaders(req(headers))
  assert.equal(cors['Access-Control-Allow-Credentials'], 'true')
})

test('web same-origin rules unchanged', () => {
  assert.ok(apiAccessOk(req({
    'x-backpiece': '1',
    origin: 'https://fixture.backpiece.com',
    host: 'fixture.backpiece.com',
    'sec-fetch-site': 'same-origin',
  }, {}), { CURSOR_APP_ID: 'hosted' }))
})