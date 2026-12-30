import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { migrate } from '../scripts/migrate.mjs'
import { decode, changes } from '../lib/storage/records.mjs'
import { createNetworkState, loadNetwork, saveNetwork, StorageError } from '../lib/storage/network.mjs'
import { collect, restore, writeBackup, readBackup } from '../lib/storage/backup.mjs'

async function isolated(name, fn) {
  const db = new PGlite(`memory://${name}-${crypto.randomUUID()}`)
  await db.transaction((tx) => migrate(tx))
  const sql = (q, p = []) => txQuery(db, q, p)
  try {
    await fn(sql, db)
  } finally {
    await db.close()
  }
}

async function txQuery(db, q, p) {
  if (q.trim() === 'begin' || q.trim() === 'commit' || q.trim() === 'rollback') return []
  return (await db.query(q, p)).rows
}

test('legacy json body migrates under row lock with project children intact', async () => {
  await isolated('migrate', async (sql, db) => {
    const legacy = {
      users: [{ id: 'artist', handle: 'ren', role: 'artist', name: 'Ren' }],
      projects: [
        {
          id: 'p1',
          artist: 'artist',
          collector: 'c1',
          appointments: [{ id: 'a1', status: 'scheduled', start: new Date().toISOString(), minutes: 60 }],
          ledger: [{ id: 'l1', kind: 'deposit', amount: 50, minutes: 0, created: new Date().toISOString() }],
          sessions: [],
          offers: [],
          notes: [],
          aftercare: [],
          materials: [],
          timeline: [],
        },
      ],
      posts: [{ id: 'flash1', author: 'artist', kind: 'flash', price: 100, deposit: 20, claimCount: 0, limit: 1 }],
      uploads: [],
      boards: [],
      messages: [],
      notifications: [],
    }
    await sql(`insert into networks(id,body) values ($1,$2)`, ['public', JSON.stringify(legacy)])
    const loaded = await loadNetwork(sql, 'public', { actor: 'c1', action: { type: 'project.claim', post: 'flash1' } })
    assert.equal(loaded.projects[0].appointments[0].id, 'a1')
    assert.equal(loaded.posts[0].id, 'flash1')
    const [row] = await sql('select structured, body::text as body from networks where id=$1', ['public'])
    assert.equal(row.structured, true)
    assert.equal(row.body, '{}')
  })
})

test('concurrent flash claims keep a single winner and serialized inventory', async () => {
  await isolated('claim', async (sql, db) => {
    const base = {
      users: [
        { id: 'artist', handle: 'a', role: 'artist', name: 'A' },
        { id: 'c1', handle: 'c1', role: 'collector', name: 'C1' },
        { id: 'c2', handle: 'c2', role: 'collector', name: 'C2' },
      ],
      posts: [{ id: 'flash1', author: 'artist', kind: 'flash', price: 100, deposit: 20, claimCount: 0, exclusive: true, limit: 1 }],
      projects: [],
      uploads: [],
      boards: [],
      messages: [],
      notifications: [],
    }
    await createNetworkState(sql, 'public', structuredClone(base))
    const claim = (actor) =>
      db.transaction(async (tx) => {
        const q = (text, params = []) => tx.query(text, params).then((r) => r.rows)
        const s = await loadNetwork(q, 'public', { actor, action: { type: 'project.claim', post: 'flash1', id: 'flash1' } })
        const post = s.posts[0]
        if (post.claimedBy || post.claimCount >= 1) throw new StorageError('sold out')
        post.claimCount = 1
        post.claimedBy = actor
        s.projects.unshift({ id: `proj-${actor}`, artist: 'artist', collector: actor, post: 'flash1', status: 'active' })
        await saveNetwork(q, 'public', s)
      })
    const results = await Promise.allSettled([claim('c1'), claim('c2')])
    const ok = results.filter((r) => r.status === 'fulfilled')
    const fail = results.filter((r) => r.status === 'rejected')
    assert.equal(ok.length, 1)
    assert.equal(fail.length, 1)
    const final = await loadNetwork(sql, 'public')
    assert.equal(final.posts[0].claimCount, 1)
    assert.equal(final.projects.length, 1)
  })
})

test('stripe.settle locks payment project before ledger settlement', async () => {
  await isolated('stripe', async (sql, db) => {
    await createNetworkState(sql, 'public', {
      users: [],
      payments: [{ id: 'pay1', project: 'p1', status: 'pending' }],
      projects: [{ id: 'p1', artist: 'a', collector: 'c', appointments: [], ledger: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] }],
      posts: [],
      uploads: [],
      boards: [],
      messages: [],
      notifications: [],
    })
    await db.transaction(async (tx) => {
      const q = (text, params = []) => tx.query(text, params).then((r) => r.rows)
      const s = await loadNetwork(q, 'public', { action: { type: 'stripe.settle', payment: 'pay1' } })
      s.payments[0].status = 'paid'
      s.projects[0].ledger.push({ id: 'l1', kind: 'deposit', amount: 20, minutes: 0, created: new Date().toISOString() })
      await saveNetwork(q, 'public', s)
    })
    const after = await loadNetwork(sql, 'public')
    assert.equal(after.payments[0].status, 'paid')
    assert.equal(after.projects[0].ledger.length, 1)
  })
})

test('backup and isolated restore round-trip structured records', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backpiece-storage-'))
  const file = join(dir, 'dump.json')
  try {
    await isolated('backup', async (sql) => {
      await createNetworkState(sql, 'demo1', {
        users: [{ id: 'artist', handle: 'x', role: 'artist', name: 'X' }],
        posts: [],
        projects: [],
        uploads: [],
        boards: [],
        messages: [],
        notifications: [],
        scheduling: { artist: { zone: 'UTC' } },
      })
      const dump = await collect(sql)
      await writeBackup(file, dump)
      await sql('delete from network_records')
      await sql('delete from networks where id=$1', ['demo1'])
      await restore(sql, await readBackup(file), { networks: ['demo1'] })
      const s = await loadNetwork(sql, 'demo1')
      assert.equal(s.users[0].handle, 'x')
      assert.equal(s.scheduling.artist.zone, 'UTC')
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('notifications-side tables survive migrations 003-012 ordering', async () => {
  const db = new PGlite(`memory://schema-${crypto.randomUUID()}`)
  await db.transaction((tx) => migrate(tx))
  const names = (await db.query('select name from schema_migrations order by 1')).rows.map((r) => r.name)
  for (const expected of ['002_records.sql', '009_storage_checkpoints.sql', '011_privacy.sql', '012_notifications.sql']) {
    assert.ok(names.includes(expected), expected)
  }
  await db.close()
})

test('commercial.document duplicate requestId is rejected', async () => {
  await isolated('commercial', async (sql, db) => {
    await createNetworkState(sql, 'public', {
      users: [],
      commercial: { expenses: [], documents: [], agreements: [], categories: [], shares: [], settlements: [] },
      projects: [],
      posts: [],
      uploads: [],
      boards: [],
      messages: [],
      notifications: [],
    })
    const action = { type: 'commercial.document', requestId: 'doc-1', kind: 'invoice', totalCents: 100 }
    const save = (extra) =>
      db.transaction(async (tx) => {
        const q = (text, params = []) => tx.query(text, params).then((r) => r.rows)
        const s = await loadNetwork(q, 'public', { actor: 'artist', action })
        s.commercial.documents.push({ id: extra, kind: 'invoice', totalCents: 100 })
        await saveNetwork(q, 'public', s)
      })
    await save('d1')
    await assert.rejects(() => save('d2'), (e) => e instanceof StorageError)
  })
})

test('encode/decode preserves id-less client notes without injecting ids', async () => {
  await isolated('notes', async (sql) => {
    const note = { owner: 'a', client: 'b', text: 'memo', updated: '2026-01-01T00:00:00.000Z' }
    const state = {
      users: [],
      clientNotes: [note, { ...note }],
      posts: [],
      projects: [],
      uploads: [],
      boards: [],
      messages: [],
      notifications: [],
    }
    await createNetworkState(sql, 'public', state)
    const round = await loadNetwork(sql, 'public')
    assert.deepEqual(round.clientNotes, state.clientNotes)
  })
})