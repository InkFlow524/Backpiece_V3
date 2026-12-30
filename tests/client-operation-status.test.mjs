import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digest } from '../lib/storage/records.mjs'
import { handle, Problem } from '../lib/session.mjs'

test('operation status uses durable request digest keys', () => {
  assert.match(`request:${digest('checkout-abc')}`, /^request:[a-f0-9]{64}$/)
})

test('client.operationStatus requires an active session', async () => {
  const req = { cookies: { get: () => undefined }, headers: { get: () => null } }
  await assert.rejects(
    () => handle(req, { type: 'client.operationStatus', requestId: 'probe-1', actor: 'missing' }),
    (e) => e instanceof Problem || e.status === 401,
  )
})