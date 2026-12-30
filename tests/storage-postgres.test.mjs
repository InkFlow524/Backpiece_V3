import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import pg from 'pg'
import { migrate } from '../scripts/migrate.mjs'
import { createNetworkState, loadNetwork, saveNetwork, StorageError } from '../lib/storage/network.mjs'
import { BackupError, collect, restore, writeBackup, readBackup } from '../lib/storage/backup.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Point at a maintenance database (e.g. …/postgres). Requires BACKPIECE_PG_ISOLATED=1. Never reuses shared app DBs. */
const adminUrl = process.env.BACKPIECE_PG_URL || ''
const enabled = process.env.BACKPIECE_PG_ISOLATED === '1' && /^postgres(ql)?:\/\//.test(adminUrl)

function dbUrl(name) {
  const u = new URL(adminUrl)
  u.pathname = `/${name}`
  return u.toString()
}

function safeDbName(name) {
  if (!/^bp_t_[a-f0-9]{16}$/.test(name)) throw new Error('invalid disposable database name')
  return name
}

async function withDisposableDb(t, fn) {
  if (!enabled) {
    t.skip('Set BACKPIECE_PG_ISOLATED=1 and BACKPIECE_PG_URL to a server maintenance database (e.g. …/postgres)')
    return
  }
  const name = safeDbName(`bp_t_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`)
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  await admin.query(`create database ${name}`)
  await admin.end()
  const p = new pg.Pool({ connectionString: dbUrl(name), max: 4 })
  // Parallel suites drop disposable DBs; terminated idle clients must not become uncaughtException.
  p.on('error', () => {})
  try {
    const client = await p.connect()
    await migrate(client, true)
    client.release()
    await fn(p)
  } finally {
    await p.end()
    const drop = new pg.Client({ connectionString: adminUrl })
    await drop.connect()
    await drop.query(`drop database if exists ${name} with (force)`)
    await drop.end()
  }
}

async function tx(p, work) {
  const client = await p.connect()
  try {
    await client.query('begin isolation level read committed')
    const sql = (q, params = []) => client.query(q, params).then((r) => r.rows)
    const result = await work(sql, client)
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally {
    client.release()
  }
}

test('postgres: payment partition + stripe.settle locks trusted project', async (t) => {
  await withDisposableDb(t, async (p) => {
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        payments: [{ id: 'pay1', project: 'p1', post: 'flash1', actor: 'c1', status: 'pending' }],
        projects: [{
          id: 'p1', artist: 'artist', collector: 'c1', appointments: [], ledger: [], sessions: [], offers: [], notes: [],
          aftercare: [], materials: [], timeline: [],
        }],
        posts: [{ id: 'flash1', author: 'artist', kind: 'flash' }],
        uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    const part = await p.query(
      `select c.relname as partition from network_records r join pg_class c on c.oid=r.tableoid
       where r.network='public' and r.collection='payments' limit 1`,
    )
    assert.equal(part.rows[0].partition, 'payment_records')
    await tx(p, async (sql) => {
      const s = await loadNetwork(sql, 'public', { action: { type: 'stripe.settle', payment: 'pay1' } })
      s.payments[0].status = 'paid'
      await saveNetwork(sql, 'public', s)
    })
    const after = await tx(p, (sql) => loadNetwork(sql, 'public'))
    assert.equal(after.payments[0].status, 'paid')
  })
})

test('postgres: legacy body migrates once, retains appointments, clears body', async (t) => {
  await withDisposableDb(t, async (p) => {
    const legacy = {
      users: [{ id: 'artist', handle: 'ren', role: 'artist', name: 'Ren' }],
      projects: [{
        id: 'p1', artist: 'artist', collector: 'c1',
        appointments: [{ id: 'a1', status: 'scheduled', start: '2030-01-01T18:00:00.000Z', minutes: 60 }],
        ledger: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [],
      }],
      scheduling: { artist: { zone: 'America/Denver' } },
      posts: [], uploads: [], boards: [], messages: [], notifications: [],
    }
    await p.query(`insert into networks(id,body) values ('public',$1)`, [JSON.stringify(legacy)])
    await Promise.all([
      tx(p, (sql) => loadNetwork(sql, 'public', { actor: 'artist', action: { type: 'schedule.settings' } })),
      tx(p, (sql) => loadNetwork(sql, 'public', { actor: 'c1', action: { type: 'project.book', id: 'p1' } })),
    ])
    const s = await tx(p, (sql) => loadNetwork(sql, 'public'))
    assert.equal(s.projects[0].appointments[0].id, 'a1')
    assert.equal(s.scheduling.artist.zone, 'America/Denver')
    const [row] = (await p.query(`select structured, body::text as body from networks where id='public'`)).rows
    assert.equal(row.structured, true)
    assert.equal(row.body, '{}')
  })
})

test('postgres: concurrent books on shared artist serialize without lost unrelated edits', async (t) => {
  await withDisposableDb(t, async (p) => {
    const start = '2030-06-01T16:00:00.000Z'
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [
          { id: 'artist', handle: 'a', role: 'artist', name: 'A' },
          { id: 'c1', handle: 'c1', role: 'collector', name: 'C1' },
          { id: 'c2', handle: 'c2', role: 'collector', name: 'C2' },
        ],
        projects: [
          { id: 'p1', artist: 'artist', collector: 'c1', appointments: [], ledger: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] },
          { id: 'p2', artist: 'artist', collector: 'c2', appointments: [], ledger: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] },
        ],
        posts: [], uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    const book = (project, actor) =>
      tx(p, async (sql) => {
        const s = await loadNetwork(sql, 'public', { actor, action: { type: 'project.book', id: project } })
        s.projects.find((x) => x.id === project).appointments.push({
          id: `appt-${project}`, start, minutes: 60, status: 'scheduled',
        })
        await saveNetwork(sql, 'public', s)
      })
    await Promise.all([book('p1', 'c1'), book('p2', 'c2')])
    await Promise.all([
      tx(p, async (sql) => {
        const s = await loadNetwork(sql, 'public', { actor: 'c1', action: { type: 'send', user: 'artist' } })
        s.messages.push({ id: crypto.randomUUID(), from: 'c1', to: 'artist', text: 'Hi', created: new Date().toISOString() })
        await saveNetwork(sql, 'public', s)
      }),
      tx(p, async (sql) => {
        const s = await loadNetwork(sql, 'public', { actor: 'artist', action: { type: 'editProfile' } })
        s.users.find((u) => u.id === 'artist').bio = 'Updated'
        await saveNetwork(sql, 'public', s)
      }),
    ])
    const final = await tx(p, (sql) => loadNetwork(sql, 'public'))
    assert.equal(final.projects.flatMap((x) => x.appointments).length, 2)
    assert.equal(final.messages.length, 1)
    assert.equal(final.users.find((u) => u.id === 'artist').bio, 'Updated')
  })
})

test('postgres: duplicate idempotent purchase rejected', async (t) => {
  await withDisposableDb(t, async (p) => {
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        projects: [{ id: 'p1', artist: 'artist', collector: 'c1', balance: 0, paid: 0, ledger: [], appointments: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] }],
        posts: [], uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    const action = { type: 'project.purchase', id: 'p1', requestId: 'req-hour-bank-1', minutes: 60, amount: 180 }
    await tx(p, async (sql) => {
      const s = await loadNetwork(sql, 'public', { actor: 'c1', action })
      s.projects[0].ledger.push({ id: 'l1', kind: 'purchase', amount: 180, minutes: 60, created: new Date().toISOString() })
      await saveNetwork(sql, 'public', s)
    })
    await assert.rejects(
      () =>
        tx(p, async (sql) => {
          const s = await loadNetwork(sql, 'public', { actor: 'c1', action })
          s.projects[0].ledger.push({ id: 'l2', kind: 'purchase', amount: 180, minutes: 60, created: new Date().toISOString() })
          await saveNetwork(sql, 'public', s)
        }),
      (e) => e instanceof StorageError,
    )
  })
})

test('postgres: commercial.expense duplicate requestId rejected', async (t) => {
  await withDisposableDb(t, async (p) => {
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        commercial: { expenses: [], categories: [], agreements: [], shares: [], settlements: [], documents: [] },
        projects: [], posts: [], uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    const action = { type: 'commercial.expense', requestId: 'exp-1', amountCents: 5000, category: 'supplies' }
    await tx(p, async (sql) => {
      const s = await loadNetwork(sql, 'public', { actor: 'artist', action })
      s.commercial.expenses.push({ id: 'e1', amountCents: 5000, category: 'supplies', created: new Date().toISOString() })
      await saveNetwork(sql, 'public', s)
    })
    await assert.rejects(
      () =>
        tx(p, async (sql) => {
          const s = await loadNetwork(sql, 'public', { actor: 'artist', action })
          s.commercial.expenses.push({ id: 'e2', amountCents: 5000, category: 'supplies', created: new Date().toISOString() })
          await saveNetwork(sql, 'public', s)
        }),
      (e) => e instanceof StorageError,
    )
  })
})

test('postgres: commercial.internal expense without requestId allows distinct writes', async (t) => {
  await withDisposableDb(t, async (p) => {
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        commercial: { expenses: [], categories: [], agreements: [], shares: [], settlements: [], documents: [] },
        projects: [], posts: [], uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    await tx(p, async (sql) => {
      const a = { type: 'commercial.expense', amountCents: 100 }
      const s = await loadNetwork(sql, 'public', { actor: 'artist', action: a })
      s.commercial.expenses.push({ id: 'e1', amountCents: 100 })
      await saveNetwork(sql, 'public', s)
      const s2 = await loadNetwork(sql, 'public', { actor: 'artist', action: { ...a, amountCents: 200 } })
      s2.commercial.expenses.push({ id: 'e2', amountCents: 200 })
      await saveNetwork(sql, 'public', s2)
    })
    const s = await tx(p, (sql) => loadNetwork(sql, 'public'))
    assert.equal(s.commercial.expenses.length, 2)
  })
})

test('postgres: backup round-trip after migrate', async (t) => {
  await withDisposableDb(t, async (p) => {
    const dir = await mkdtemp(join(tmpdir(), 'bp-pg-backup-'))
    const file = join(dir, 'dump.json')
    try {
      await tx(p, (sql) =>
        createNetworkState(sql, 'net1', {
          users: [{ id: 'artist', handle: 'z', role: 'artist', name: 'Z' }],
          posts: [], projects: [], uploads: [], boards: [], messages: [], notifications: [],
          scheduling: { artist: { zone: 'UTC' } },
        }),
      )
      const dump = await tx(p, (sql) => collect(sql))
      await writeBackup(file, dump)
      await p.query(`delete from network_records where network='net1'`)
      await p.query(`delete from networks where id='net1'`)
      const backup = await readBackup(file)
      await tx(p, (sql) => restore(sql, backup, { networks: ['net1'] }))
      const s = await tx(p, (sql) => loadNetwork(sql, 'net1'))
      assert.equal(s.scheduling.artist.zone, 'UTC')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test('postgres: restore retains evaluation_owner and clears tokens/sessions only', async (t) => {
  await withDisposableDb(t, async (p) => {
    const accountId = crypto.randomUUID()
    await p.query(`insert into accounts(id,email,password_hash) values ($1,$2,$3)`, [accountId, 'owner@example.invalid', 'salt:hex'])
    await p.query(`insert into evaluation_owner(singleton,account_id) values (true,$1)`, [accountId])
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        projects: [{ id: 'p1', artist: 'a', collector: 'c1', ledger: [], appointments: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] }],
        posts: [], uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    await p.query(`insert into account_tokens(token_hash,kind,email,expires) values ($1,'invite',$2,now()+interval '1 day')`, ['deadbeef', 't@e.invalid'])
    await p.query(`insert into sessions(token_hash,network,actor) values ('abc','public',$1)`, [accountId])
    await tx(p, async (sql) => {
      const s = await loadNetwork(sql, 'public', { actor: 'c1', action: { type: 'project.purchase', id: 'p1', requestId: 'keep-me', minutes: 60, amount: 180 } })
      s.projects[0].ledger.push({ id: 'l1', kind: 'purchase', amount: 180, minutes: 60, created: new Date().toISOString() })
      await saveNetwork(sql, 'public', s)
    })
    const dump = await tx(p, (sql) => collect(sql))
    await tx(p, async (sql) => {
      await sql('delete from evaluation_owner')
      await sql('delete from accounts')
      await sql('delete from network_operations')
      await sql('delete from network_records')
      await sql('delete from networks')
    })
    await tx(p, (sql) => restore(sql, dump))
    assert.equal((await p.query(`select account_id::text as id from evaluation_owner`)).rows[0].id, accountId)
    assert.equal((await p.query('select count(*)::int as n from account_tokens')).rows[0].n, 0)
    assert.equal((await p.query('select count(*)::int as n from sessions')).rows[0].n, 0)
    assert.ok((await p.query(`select count(*)::int as n from network_operations where operation like 'request:%'`)).rows[0].n >= 1)
  })
})

test('postgres: restore blocks replay of purchase expense and commercial expense', async (t) => {
  await withDisposableDb(t, async (p) => {
    await tx(p, (sql) =>
      createNetworkState(sql, 'public', {
        users: [],
        commercial: { expenses: [], categories: [], agreements: [], shares: [], settlements: [], documents: [] },
        payments: [{ id: 'pay1', project: 'p1', post: 'flash1', actor: 'c1', status: 'pending' }],
        projects: [{ id: 'p1', artist: 'a', collector: 'c1', ledger: [], appointments: [], sessions: [], offers: [], notes: [], aftercare: [], materials: [], timeline: [] }],
        posts: [{ id: 'flash1', author: 'a', kind: 'flash' }],
        uploads: [], boards: [], messages: [], notifications: [],
      }),
    )
    const purchase = { type: 'project.purchase', id: 'p1', requestId: 'hour-restore-1', minutes: 60, amount: 180 }
    const expense = { type: 'commercial.expense', requestId: 'exp-restore-1', amountCents: 2500, category: 'ink' }
    const settle = { type: 'stripe.settle', payment: 'pay1', requestId: 'settle-restore-1' }
    await tx(p, async (sql) => {
      const s = await loadNetwork(sql, 'public', { actor: 'c1', action: purchase })
      s.projects[0].ledger.push({ id: 'l1', kind: 'purchase', amount: 180, minutes: 60, created: new Date().toISOString() })
      s.projects[0].balance = 60
      s.projects[0].paid = 180
      await saveNetwork(sql, 'public', s)
      const c = await loadNetwork(sql, 'public', { actor: 'artist', action: expense })
      c.commercial.expenses.push({ id: 'e1', amountCents: 2500, category: 'ink', created: new Date().toISOString() })
      await saveNetwork(sql, 'public', c)
      const pay = await loadNetwork(sql, 'public', { actor: 'c1', action: settle })
      pay.payments[0].status = 'paid'
      await saveNetwork(sql, 'public', pay)
    })
    const dump = await tx(p, (sql) => collect(sql))
    await tx(p, (sql) => restore(sql, dump))
    const snap = await tx(p, (sql) => loadNetwork(sql, 'public'))
    const ledgerLen = snap.projects[0].ledger.length
    const expenseLen = snap.commercial.expenses.length
    assert.equal(snap.payments[0].status, 'paid')
    await assert.rejects(
      () =>
        tx(p, async (sql) => {
          const s = await loadNetwork(sql, 'public', { actor: 'c1', action: purchase })
          s.projects[0].ledger.push({ id: 'l2', kind: 'purchase', amount: 180, minutes: 60, created: new Date().toISOString() })
          await saveNetwork(sql, 'public', s)
        }),
      (e) => e instanceof StorageError,
    )
    await assert.rejects(
      () =>
        tx(p, async (sql) => {
          const s = await loadNetwork(sql, 'public', { actor: 'artist', action: expense })
          s.commercial.expenses.push({ id: 'e2', amountCents: 2500, category: 'ink', created: new Date().toISOString() })
          await saveNetwork(sql, 'public', s)
        }),
      (e) => e instanceof StorageError,
    )
    await assert.rejects(
      () =>
        tx(p, async (sql) => {
          const s = await loadNetwork(sql, 'public', { actor: 'c1', action: settle })
          s.payments[0].status = 'paid'
          await saveNetwork(sql, 'public', s)
        }),
      (e) => e instanceof StorageError,
    )
    const after = await tx(p, (sql) => loadNetwork(sql, 'public'))
    assert.equal(after.projects[0].ledger.length, ledgerLen)
    assert.equal(after.commercial.expenses.length, expenseLen)
    assert.equal(after.payments[0].status, 'paid')
  })
})

test('postgres: restore fail-closed when backup omits claimed owner', async (t) => {
  await withDisposableDb(t, async (p) => {
    const accountId = crypto.randomUUID()
    await p.query(`insert into accounts(id,email,password_hash) values ($1,$2,$3)`, [accountId, 'o@e.invalid', 'x'])
    await p.query(`insert into evaluation_owner(singleton,account_id) values (true,$1)`, [accountId])
    const dump = await tx(p, (sql) => collect(sql))
    delete dump.tables.evaluation_owner
    dump.checksum = createHash('sha256').update(JSON.stringify(dump.tables)).digest('hex')
    await assert.rejects(() => tx(p, (sql) => restore(sql, dump)), BackupError)
  })
})

test('postgres: restore cancels queued notification dispatch', async (t) => {
  await withDisposableDb(t, async (p) => {
    await p.query(`insert into networks(id,body,structured) values ('public','{}',true)`)
    await p.query(
      `insert into notification_events(id,network,actor,event_key,kind,channel,route,due_at,status)
       values (gen_random_uuid(),'public','artist','k1','remind','email','/',now(),'queued')`,
    )
    const dump = await tx(p, (sql) => collect(sql))
    await p.query(`delete from notification_events`)
    await tx(p, (sql) => restore(sql, dump))
    const [row] = (await p.query(`select status from notification_events limit 1`)).rows
    assert.equal(row.status, 'cancelled')
  })
})