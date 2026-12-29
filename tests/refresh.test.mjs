import assert from 'node:assert/strict'
import test from 'node:test'
import { handle } from '../lib/session.mjs'
import { transaction } from '../lib/db.mjs'
import { loadNetwork, networkVersion, saveNetwork } from '../lib/storage/network.mjs'

test('idle opens skip domain reads; deletes, rollback and notification-only changes invalidate correctly', async t => {
  delete process.env.DATABASE_URL
  delete process.env.CURSOR_APP_ID
  process.env.BACKPIECE_DB = `memory://refresh-${crypto.randomUUID()}`
  const cookies = {}
  const req = { cookies: { get: key => ({ value: cookies[key] }) }, headers: new Headers() }
  const open = since => handle(req, { type: 'open', since })
  const initial = await open()
  Object.assign(cookies, initial.cookies)
  const db = await globalThis.backpieceLocal
  t.after(() => db.close())
  const [{ network }] = await transaction(sql => sql('select network from sessions'))
  const board = await handle(req, { actor: initial.state.me, type: 'board', name: 'Disposable' })
  const check = () => transaction(sql => networkVersion(sql, network))
  assert.equal(await check(), 1n)

  const queries = []
  const run = db.transaction.bind(db)
  const spy = t.mock.method(db, 'transaction', work => run(tx => work({
    query(text, params) {
      queries.push(text)
      return tx.query(text, params)
    },
  })))
  const idle = await open(board.revision)
  spy.mock.restore()
  assert.equal(idle.unchanged, true)
  assert.ok(queries.some(q => q.includes('storage_checkpoints')))
  assert.ok(!queries.some(q => q.includes('network_records')))

  async function remove(sql) {
    const state = await loadNetwork(sql, network)
    state.boards = state.boards.filter(item => item.name !== 'Disposable')
    await saveNetwork(sql, network, state)
  }
  await assert.rejects(transaction(async sql => {
    await remove(sql)
    throw Error('abort write')
  }), /abort write/)
  assert.equal(await check(), 1n)
  await transaction(remove)
  assert.equal(await check(), 2n)
  const after = await open(idle.revision)
  assert.ok(!after.state.boards.some(item => item.name === 'Disposable'))
  await handle(req, { type: 'notifications.preview', actor: after.state.me, kind: 'message', channel: 'inbox' })
  assert.equal(await check(), 2n)
  const updated = await open(after.revision)
  assert.equal(updated.state.notificationCenter.history[0].kind, 'message')
  assert.equal((await open(updated.revision)).unchanged, true)
})
