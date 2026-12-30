import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  apiAccessOk,
  mobileBundledClient,
  mobileCorsHeaders,
  mobilePreflightOk,
} from '../lib/api-access.mjs'

function req(headers, host = 'fixture.backpiece.com') {
  return {
    headers: {
      get: (k) => headers[k.toLowerCase()] ?? null,
    },
    nextUrl: { protocol: 'https:' },
  }
}

test('mobile bundled client access and CORS without cookies', () => {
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
  assert.equal(cors['Access-Control-Allow-Origin'], 'null')
  assert.equal(cors['Access-Control-Allow-Credentials'], undefined)
})

test('OPTIONS preflight succeeds without X-Backpiece-Client on the OPTIONS request', () => {
  const preflight = req({
    origin: 'null',
    host: '127.0.0.1:3000',
    'access-control-request-headers': 'content-type, x-backpiece, authorization',
    'access-control-request-method': 'POST',
  })
  assert.ok(mobilePreflightOk(preflight, {}))
  const cors = mobileCorsHeaders(preflight, { preflight: true })
  assert.match(cors['Access-Control-Allow-Headers'], /x-backpiece/)
})

test('OPTIONS preflight allows app-local bundle origin', () => {
  const preflight = req({
    origin: 'backpiece-bundle://localhost',
    host: '127.0.0.1:3000',
    'access-control-request-headers': 'content-type, x-backpiece, x-backpiece-client',
    'access-control-request-method': 'POST',
  })
  assert.ok(mobilePreflightOk(preflight, {}))
})

test('app-local bundle origin may call API on loopback', () => {
  const headers = {
    'x-backpiece': '1',
    'x-backpiece-client': 'mobile',
    origin: 'backpiece-bundle://localhost',
    host: '127.0.0.1:3000',
  }
  assert.ok(apiAccessOk(req(headers, '127.0.0.1:3000'), {}))
})

test('OPTIONS without requested x-backpiece is rejected', () => {
  const preflight = req({
    origin: 'null',
    host: '127.0.0.1:3000',
    'access-control-request-headers': 'content-type',
  })
  assert.equal(mobilePreflightOk(preflight, {}), false)
})

test('web same-origin rules unchanged', () => {
  assert.ok(apiAccessOk(req({
    'x-backpiece': '1',
    origin: 'https://fixture.backpiece.com',
    host: 'fixture.backpiece.com',
    'sec-fetch-site': 'same-origin',
  }, {}), { CURSOR_APP_ID: 'hosted' }))
})