import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  allocateRequestId,
  clearScope,
  clearAll,
  listPending,
  markUncertain,
  operationScope,
  purgeLegacyFinancialRetry,
  retainOnlyAccount,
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
  const id1 = allocateRequestId(storage, viewerA, actorA, scope)
  const id2 = allocateRequestId(storage, viewerA, actorA, scope)
  assert.equal(id1, id2)
})

test('ledger refresh does not change scope or requestId', () => {
  const storage = mem()
  const scope = operationScope('stripe.pay', { project: 'p1', purpose: 'hours', offer: 'o1' })
  allocateRequestId(storage, viewerA, actorA, scope)
  const idAfter = allocateRequestId(storage, viewerA, actorA, scope)
  const otherScope = operationScope('stripe.pay', { project: 'p1', purpose: 'hours', offer: 'o2' })
  const differentOffer = allocateRequestId(storage, viewerA, actorA, otherScope)
  assert.notEqual(idAfter, differentOffer)
})

test('account switch keeps pending slots until each account returns', () => {
  const storage = mem()
  const scope = operationScope('project.collect', { id: 'p1', purpose: 'tip' })
  allocateRequestId(storage, viewerA, actorA, scope)
  markUncertain(storage, viewerA, actorA, scope, 'tip-id-1')
  allocateRequestId(storage, viewerB, actorB, operationScope('commercial.expense', {}))
  retainOnlyAccount(storage, viewerB, actorB)
  assert.equal(listPending(storage, viewerA, actorA).length, 1)
  assert.equal(listPending(storage, viewerB, actorB).length, 1)
})

test('legacy plaintext retry key is removed on account retention', () => {
  const storage = mem()
  storage.setItem('backpiece.financial-retry', '{"note":"secret"}')
  retainOnlyAccount(storage, viewerA, actorA)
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

test('remount reuses request id for same expense scope without random checkout intent', () => {
  const storage = mem()
  const scope = operationScope('commercial.expense', {})
  const first = allocateRequestId(storage, viewerA, actorA, scope)
  const second = allocateRequestId(storage, viewerA, actorA, scope)
  assert.equal(first, second)
})

test('uncertain slot survives remount simulation without storing payload', () => {
  const storage = mem()
  clearAll(storage)
  const scope = operationScope('project.session', { id: 'p1' })
  const id = allocateRequestId(storage, viewerA, actorA, scope)
  markUncertain(storage, viewerA, actorA, scope, id)
  const raw = storage.getItem('backpiece.pending-operations')
  assert.ok(raw)
  assert.doesNotMatch(raw, /note|password|amountCents/)
  const remount = mem()
  remount.setItem('backpiece.pending-operations', raw)
  const pending = listPending(remount, viewerA, actorA)
  assert.equal(pending[0].requestId, id)
  assert.equal(allocateRequestId(remount, viewerA, actorA, scope), id)
})

test('successful scope clears id; new checkout gets new id', () => {
  const storage = mem()
  const scope = operationScope('finance.record', { id: 'p1', kind: 'tip' })
  const first = allocateRequestId(storage, viewerA, actorA, scope)
  clearScope(storage, viewerA, actorA, scope)
  const second = allocateRequestId(storage, viewerA, actorA, scope)
  assert.notEqual(first, second)
})

test('commercial and workspace scopes are isolated', () => {
  const storage = mem()
  const work = operationScope('project.purchase', { project: 'p1', purpose: 'deposit' })
  const comm = operationScope('commercial.expense', {})
  const a = allocateRequestId(storage, viewerA, actorA, work)
  const b = allocateRequestId(storage, viewerA, actorA, comm)
  assert.notEqual(a, b)
})