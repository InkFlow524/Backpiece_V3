/**
 * Run against a local production server with CURSOR_APP_ID, isolated Postgres
 * and no NOTIFICATIONS_ORIGIN. Both host headers carry the provider address.
 */
import assert from 'node:assert/strict'
import { request } from 'playwright'

const internal = process.env.BASE_URL || 'http://127.0.0.1:3600'
const publicOrigin =
  process.env.BACKPIECE_PUBLIC_ORIGIN?.trim() || 'https://backpiece-release-verify.cursorapps.test'
const providerHost = new URL(internal).host
assert.ok(['localhost', '127.0.0.1'].includes(new URL(internal).hostname))
assert.notEqual(providerHost, new URL(publicOrigin).host)

const http = await request.newContext()
const headers = {
  'X-Backpiece': '1',
  Origin: publicOrigin,
  'Sec-Fetch-Site': 'same-origin',
  'X-Forwarded-Host': providerHost,
  'X-Forwarded-Proto': 'https',
}
const open = (overrides = {}) =>
  http.post(`${internal}/api`, { headers: { ...headers, ...overrides }, data: { type: 'open' } })

try {
  const ok = await open()
  assert.equal(ok.status(), 200, 'hosted feed with provider Host and X-Forwarded-Host')
  assert.equal((await ok.json()).state.demo, true)
  const cookies = ok.headers()['set-cookie'] || ''
  for (const flag of [/Secure/i, /HttpOnly/i, /SameSite=Lax/i]) assert.match(cookies, flag)
  assert.equal((await open({ 'Sec-Fetch-Site': 'none' })).status(), 200)
  assert.equal((await open({ 'Sec-Fetch-Site': undefined, Origin: new URL(internal).origin })).status(), 200)

  for (const [reason, overrides] of [
    ['missing app header', { 'X-Backpiece': undefined }],
    ['cross-site even with matching host', { 'Sec-Fetch-Site': 'cross-site', Origin: new URL(internal).origin }],
    ['same-site', { 'Sec-Fetch-Site': 'same-site' }],
    ['unknown metadata', { 'Sec-Fetch-Site': 'unknown' }],
    ['malformed origin', { Origin: 'invalid' }],
    ['origin with path', { Origin: `${publicOrigin}/feed` }],
    ['non-web origin', { Origin: `ftp://${providerHost}` }],
    ['opaque origin', { Origin: 'null' }],
    ['missing origin and metadata', { 'Sec-Fetch-Site': undefined, Origin: undefined }],
    ['null origin without metadata', { 'Sec-Fetch-Site': undefined, Origin: 'null' }],
    ['unmatched origin without metadata', { 'Sec-Fetch-Site': undefined }],
  ]) {
    assert.equal((await open(overrides)).status(), 403, reason)
  }
  console.log('PASS: hosted proxy feed, cookie protections, origin fallback and rejection cases')
} finally {
  await http.dispose()
}