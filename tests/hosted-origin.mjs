/**
 * POST /api must accept the browser Origin for the public site when the Node host
 * and forwarded Host differ (reverse proxy), with Sec-Fetch-Site: same-origin.
 */
import assert from 'node:assert/strict'
import { request } from 'playwright'

const internal = process.env.BASE_URL || 'http://127.0.0.1:3600'
const publicOrigin =
  process.env.BACKPIECE_PUBLIC_ORIGIN?.trim() || 'https://backpiece-release-verify.cursorapps.test'
const publicHost = new URL(publicOrigin).host

const http = await request.newContext()
try {
  const forbidden = await http.post(`${internal}/api`, {
    headers: { 'Content-Type': 'application/json', 'X-Backpiece': '1' },
    data: { type: 'open' },
  })
  assert.equal(forbidden.status(), 403)

  const ok = await http.post(`${internal}/api`, {
    headers: {
      'Content-Type': 'application/json',
      'X-Backpiece': '1',
      Origin: publicOrigin,
      'Sec-Fetch-Site': 'same-origin',
      'X-Forwarded-Host': publicHost,
      'X-Forwarded-Proto': 'https',
    },
    data: { type: 'open' },
  })
  assert.ok(ok.ok(), await ok.text())
  const cookies = ok.headers()['set-cookie'] || ''
  assert.match(cookies, /Secure/i, 'hosted-style POST should set Secure session cookies')
  console.log('PASS: POST /api with public Origin + forwarded host (same-origin fetch metadata)')
} finally {
  await http.dispose()
}