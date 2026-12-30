import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  beginFinancialWrite,
  clearScope,
  listPending,
  markUncertain,
  operationScope,
  recoveryAccount,
  sameFinancialScope,
} from '../lib/financial-pending.mjs'
import { inspectFinancialOperation } from '../lib/financial-operation-status.mjs'

function mem() {
  const map = new Map()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  }
}

const viewerA = 'viewer-a'
const actorA = 'artist-a'
const viewerB = 'viewer-b'
const actorB = 'artist-b'

test('restart preserves requestId for same account and purchase scope', () => {
  const storage = mem()
  const scope = operationScope('project.purchase', { project: 'p1', purpose: 'hours', offer: 'o1' })
  const write = beginFinancialWrite(storage, viewerA, actorA, scope)
  const [pending] = listPending(storage, viewerA, actorA)
  assert.equal(write.requestId, pending.requestId)
  assert.ok(sameFinancialScope(pending, scope))
})

test('ledger refresh does not change scope or requestId', () => {
  const storage = mem()
  const scope = operationScope('stripe.pay', { project: 'p1', purpose: 'hours', offer: 'o1' })
  const first = beginFinancialWrite(storage, viewerA, actorA, scope)
  const refreshed = operationScope('stripe.pay', { project: 'p1', purpose: 'hours', offer: 'o1', version: 2 })
  const otherScope = operationScope('stripe.pay', { project: 'p1', purpose: 'hours', offer: 'o2' })
  assert.ok(sameFinancialScope(first, refreshed))
  assert.ok(!sameFinancialScope(first, otherScope))
  assert.equal(listPending(storage, viewerA, actorA)[0].requestId, first.requestId)
})

test('account switch keeps pending slots until each account returns', () => {
  const storage = mem()
  const scope = operationScope('project.collect', { id: 'p1', purpose: 'tip' })
  beginFinancialWrite(storage, viewerA, actorA, scope)
  beginFinancialWrite(storage, viewerB, actorB, operationScope('commercial.expense', {}))
  recoveryAccount(storage, viewerB, { me: actorB, demo: true })
  assert.equal(listPending(storage, viewerA, actorA).length, 1)
  assert.equal(listPending(storage, viewerB, actorB).length, 1)
})

test('legacy plaintext retry key is removed on account retention', () => {
  const storage = mem()
  storage.setItem('backpiece.financial-retry', '{"note":"secret"}')
  recoveryAccount(storage, viewerA, { me: actorA })
  assert.equal(storage.getItem('backpiece.financial-retry'), null)
})

test('operation status distinguishes failed payments from saved ledger changes', () => {
  const actor = 'artist-1'
  const key = 'pay-attempt-1'
  const state = {
    payments: [{ actor, requestId: key, status: 'failed', amountCents: 10000 }],
    projects: [],
    expenses: [],
  }
  assert.equal(inspectFinancialOperation(state, actor, key).effect, 'failed')
  state.payments[0].status = 'paid'
  assert.equal(inspectFinancialOperation(state, actor, key).effect, 'succeeded')
})

test('old intent slots migrate across login without merging actors or demo networks', () => {
  const storage = mem()
  const scope = operationScope('commercial.expense', {})
  const old = 'a'.repeat(64)
  markUncertain(storage, old, actorA, `${scope}|old-intent`, 'expense-one')
  markUncertain(storage, old, actorB, scope, 'expense-two')
  markUncertain(storage, old, 'artist', scope, 'private-demo')
  const current = recoveryAccount(storage, viewerA, { me: actorA, financialAccount: 'stable' })
  const [item] = listPending(storage, current, actorA)
  assert.ok(sameFinancialScope(item, scope))
  assert.equal(item.requestId, 'expense-one')
  assert.equal(listPending(storage, old, actorB)[0].requestId, 'expense-two')
  const demo = recoveryAccount(storage, viewerA, { me: 'artist', demo: true, financialAccount: 'different' })
  assert.deepEqual(listPending(storage, demo, 'artist'), [])
  assert.equal(listPending(storage, old, 'artist')[0].requestId, 'private-demo')
})

test('uncertain slot survives remount simulation without storing payload', () => {
  const storage = mem()
  const scope = operationScope('project.session', { id: 'p1', note: 'secret', amountCents: 17569 })
  const { requestId: id } = beginFinancialWrite(storage, viewerA, actorA, scope)
  const raw = storage.getItem('backpiece.pending-operations')
  assert.ok(raw)
  assert.doesNotMatch(raw.replaceAll(id, ''), /note|password|amountCents|secret|17569/)
  const remount = mem()
  remount.setItem('backpiece.pending-operations', raw)
  const pending = listPending(remount, viewerA, actorA)
  assert.equal(pending[0].requestId, id)
  assert.ok(sameFinancialScope(pending[0], scope))
})

test('successful scope clears id; new checkout gets new id', () => {
  const storage = mem()
  const scope = operationScope('finance.record', { id: 'p1', kind: 'tip' })
  const first = beginFinancialWrite(storage, viewerA, actorA, scope)
  const second = beginFinancialWrite(storage, viewerA, actorA, scope)
  assert.notEqual(first.requestId, second.requestId)
  clearScope(storage, viewerA, actorA, first.scope)
  assert.deepEqual(listPending(storage, viewerA, actorA).map(item => item.requestId), [second.requestId])
})

test('commercial and workspace scopes are isolated', () => {
  const storage = mem()
  const work = operationScope('project.purchase', { project: 'p1', purpose: 'deposit' })
  const comm = operationScope('commercial.expense', {})
  const a = beginFinancialWrite(storage, viewerA, actorA, work)
  assert.ok(!sameFinancialScope(a, comm))
})

test('reserved, expired, failed refund and partially refunded are not payment success', () => {
  const payment = { actor: actorA, artist: actorB, requestId: 'payment', status: 'reserved',
    refunds: [{ requestId: 'refund', status: 'failed' }] }
  const state = { payments: [payment] }
  const check = () => inspectFinancialOperation(state, actorA, 'payment').effect
  assert.equal(check(), 'pending')
  payment.expires = '2020-01-01T00:00:00Z'
  assert.equal(check(), 'failed')
  payment.status = 'partial_refund'
  assert.equal(check(), 'partial_refund')
  assert.equal(inspectFinancialOperation(state, actorB, 'refund').effect, 'failed')
  assert.equal(inspectFinancialOperation(state, actorA, 'refund').effect, 'none')
  payment.refunds[0].status = 'pending'
  assert.equal(inspectFinancialOperation(state, actorB, 'refund').effect, 'pending')
})