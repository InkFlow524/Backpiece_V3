/**
 * V3 multi-account concurrency acceptance (opt-in disposable PostgreSQL only).
 * Does not use or reset shared databases (e.g. backpiece_storage_test).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { migrate } from '../scripts/migrate.mjs'
import {
  createNetworkState,
  loadNetwork,
  saveNetwork,
  StorageError,
} from '../lib/storage/network.mjs'
import { mutate } from '../lib/network.mjs'
import { viewBusiness } from '../lib/business.mjs'
import { projectFinance, financeReport } from '../lib/finance.mjs'
import { commercialReport } from '../lib/finance/studio.mjs'
import { viewCommercial } from '../lib/finance/invoices.mjs'
import { today } from '../lib/finance/expenses.mjs'

const optInUrl = process.env.BACKPIECE_V3_CONCURRENCY_PG_URL || ''
const pgEnabled = /^postgres(ql)?:\/\//.test(optInUrl)

function asUrl(connectionString) {
  return connectionString.replace(/^postgresql:/, 'postgres:')
}

function maintenanceUrl(connectionString) {
  const parsed = new URL(asUrl(connectionString))
  parsed.pathname = '/postgres'
  return parsed.href
}

function databaseUrl(connectionString, dbName) {
  const parsed = new URL(asUrl(connectionString))
  parsed.pathname = `/${dbName}`
  return parsed.href
}

function pool(connectionString, max = 8) {
  const p = new pg.Pool({ connectionString, max })
  // Idle clients can receive admin terminate events; absorb so teardown stays controlled.
  p.on('error', () => {})
  return p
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

async function createDisposableDatabase(adminUrl) {
  const dbName = `v3_conc_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const admin = new pg.Client({ connectionString: maintenanceUrl(adminUrl) })
  await admin.connect()
  try {
    await admin.query(`create database ${dbName}`)
  } finally {
    await admin.end()
  }
  const url = databaseUrl(adminUrl, dbName)
  const p = pool(url)
  const client = await p.connect()
  try {
    await migrate(client, true)
  } finally {
    client.release()
  }
  return { url, dbName, maintenance: maintenanceUrl(adminUrl) }
}

async function dropDisposableDatabase({ dbName, maintenance }) {
  const admin = new pg.Client({ connectionString: maintenance })
  await admin.connect()
  try {
    await admin.query(
      `select pg_terminate_backend(pid)
       from pg_stat_activity
       where datname = $1 and pid <> pg_backend_pid()`,
      [dbName],
    )
    await admin.query(`drop database if exists ${dbName} with (force)`)
  } finally {
    await admin.end()
  }
}

function later(minutes) {
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

function defaultScheduling(artistId, tattooAuto = true) {
  return {
    zone: 'UTC',
    revision: 0,
    cancelHours: 0,
    moveHours: 0,
    tattoo: { auto: tattooAuto, min: 30, max: 480, before: 0, after: 0 },
    consult: { auto: false, min: 30, max: 120, before: 0, after: 0 },
    weekly: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      start: '00:00',
      end: '24:00',
      kind: 'both',
    })),
    exceptions: [],
  }
}

function actors() {
  const artist = {
    id: 'art-v3',
    role: 'artist',
    name: 'Artist V3',
    handle: 'artv3',
    rate: 150,
    followers: ['col-a', 'col-b'],
    open: true,
  }
  const artist2 = {
    id: 'art-v3b',
    role: 'artist',
    name: 'Artist V3 B',
    handle: 'artv3b',
    rate: 150,
    followers: ['col-a'],
    open: true,
  }
  const colA = { id: 'col-a', role: 'collector', name: 'Collector A', handle: 'cola' }
  const colB = { id: 'col-b', role: 'collector', name: 'Collector B', handle: 'colb' }
  const colC = { id: 'col-c', role: 'collector', name: 'Collector C', handle: 'colc' }
  const studio = { id: 'stu-v3', role: 'studio', name: 'Studio V3', handle: 'stuv3' }
  return { artist, artist2, colA, colB, colC, studio }
}

function project(id, collector, artistId, extra = {}) {
  const created = new Date().toISOString()
  return {
    id,
    artist: artistId,
    collector,
    title: `Project ${id}`,
    status: 'active',
    price: 1200,
    deposit: 100,
    paid: 100,
    rate: 150,
    balance: 0,
    created,
    ledger: [
      {
        id: `dep-${id}`,
        kind: 'deposit',
        author: collector,
        cashCents: 10_000,
        amountCents: 10_000,
        method: 'test',
        created,
        note: 'fixture deposit',
      },
    ],
    sessions: [],
    timeline: [],
    appointments: [],
    offers: [],
    notes: [],
    aftercare: [],
    materials: [],
    ...extra,
  }
}

function fixtureState() {
  const { artist, artist2, colA, colB, colC, studio } = actors()
  return {
    users: [artist, artist2, colA, colB, colC, studio],
    posts: [
      {
        id: 'flash-exclusive',
        kind: 'flash',
        author: artist.id,
        title: 'Exclusive flash',
        privacy: 'public',
        image: '/flash/test.webp',
        price: 400,
        deposit: 100,
        exclusive: true,
        claimCount: 0,
        placement: 'Arm',
      },
    ],
    projects: [
      project('p-overlap-a', colA.id, artist.id),
      project('p-overlap-b', colB.id, artist.id),
      project('p-col-art-a', colA.id, artist.id),
      project('p-col-art-b', colA.id, artist2.id),
      project('p-control', colC.id, artist.id),
      project('p-approve', colA.id, artist.id),
      project('p-studio', colA.id, artist.id),
      project('p-finance', colA.id, artist.id),
      project('p-settle', colA.id, artist.id),
    ],
    studios: [
      {
        id: studio.id,
        name: studio.name,
        hours: 'Daily',
        members: [{ artist: artist.id, kind: 'resident', scheduling: true }],
        invitations: [],
        activity: [],
      },
    ],
    scheduling: {
      [artist.id]: defaultScheduling(artist.id, true),
      [artist2.id]: defaultScheduling(artist2.id, true),
    },
    uploads: [],
    boards: [],
    messages: [],
    notifications: [],
    payments: [],
  }
}

async function runAct(p, network, me, action) {
  const ctx = { network, env: {}, demo: false }
  return tx(p, async (sql) => {
    const s = await loadNetwork(sql, network, { actor: me.id, action })
    const user = s.users.find((u) => u.id === me.id)
    const result = await mutate(s, user, action, ctx)
    await saveNetwork(sql, network, s)
    return { result, snapshot: structuredClone(s) }
  })
}

async function readNetwork(p, network) {
  return tx(p, (sql) => loadNetwork(sql, network))
}

test('v3 acceptance: multi-account postgres concurrency', { skip: !pgEnabled }, async () => {
  const disposable = await createDisposableDatabase(optInUrl)
  const network = `v3-acc-${randomUUID().slice(0, 8)}`
  const p = pool(disposable.url, 8)
  let fresh

  try {
  await tx(p, (sql) => createNetworkState(sql, network, fixtureState()))

  const { artist, artist2, colA, colB, colC, studio } = actors()
  const slot = later(10_080)

  // ── 1. Same artist/time, different collectors ──
  const overlapRace = await Promise.allSettled([
    runAct(p, network, colA, {
      type: 'project.book',
      id: 'p-overlap-a',
      start: slot,
      minutes: 120,
      kind: 'tattoo',
      note: 'Race A',
    }),
    runAct(p, network, colB, {
      type: 'project.book',
      id: 'p-overlap-b',
      start: slot,
      minutes: 120,
      kind: 'tattoo',
      note: 'Race B',
    }),
  ])
  assert.equal(overlapRace.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(String(overlapRace.find((r) => r.status === 'rejected')?.reason?.message || ''), /overlap/i)

  let s = await readNetwork(p, network)
  assert.equal(
    s.projects
      .filter((pr) => ['p-overlap-a', 'p-overlap-b'].includes(pr.id))
      .flatMap((pr) => pr.appointments.filter((a) => a.status === 'scheduled')).length,
    1,
  )

  // ── 2. Same collector, different artists, same instant (collector calendar conflict) ──
  const collectorSlot = later(12_000)
  const crossArtistRace = await Promise.allSettled([
    runAct(p, network, colA, {
      type: 'project.book',
      id: 'p-col-art-a',
      start: collectorSlot,
      minutes: 90,
      kind: 'tattoo',
      note: 'Artist A',
    }),
    runAct(p, network, colA, {
      type: 'project.book',
      id: 'p-col-art-b',
      start: collectorSlot,
      minutes: 90,
      kind: 'tattoo',
      note: 'Artist B',
    }),
  ])
  assert.equal(crossArtistRace.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(String(crossArtistRace.find((r) => r.status === 'rejected')?.reason?.message || ''), /overlap/i)
  s = await readNetwork(p, network)
  assert.equal(
    s.projects
      .filter((pr) => ['p-col-art-a', 'p-col-art-b'].includes(pr.id))
      .flatMap((pr) => pr.appointments.filter((a) => a.status === 'scheduled')).length,
    1,
  )

  // ── 3. Pending consult, parallel studio book, artist vs studio approve race ──
  const consultOut = await runAct(p, network, colA, {
    type: 'project.book',
    id: 'p-approve',
    start: later(20_160),
    minutes: 45,
    kind: 'consult',
    note: 'Needs approval',
  })
  assert.equal(consultOut.result.status, 'pending')

  const studioOut = await runAct(p, network, studio, {
    type: 'project.book',
    id: 'p-studio',
    start: later(30_240),
    minutes: 60,
    kind: 'tattoo',
    note: 'Studio booked',
  })
  assert.equal(studioOut.result.status, 'scheduled')

  s = await readNetwork(p, network)
  const bookingsBeforeApprove = viewBusiness(s, studio).business.bookings.length

  const approvePayload = {
    type: 'schedule.approve',
    id: 'p-approve',
    appointment: consultOut.result.appointment,
    note: 'Approved under concurrency',
  }
  const approvalRace = await Promise.allSettled([
    runAct(p, network, artist, approvePayload),
    runAct(p, network, studio, approvePayload),
  ])
  assert.equal(approvalRace.filter((r) => r.status === 'fulfilled').length, 1)
  assert.ok(approvalRace.some((r) => r.status === 'rejected'), 'artist vs studio: only one approver wins')

  const duplicateArtistApprove = await Promise.allSettled([
    runAct(p, network, artist, approvePayload),
    runAct(p, network, artist, approvePayload),
  ])
  assert.equal(duplicateArtistApprove.filter((r) => r.status === 'fulfilled').length, 0)

  s = await readNetwork(p, network)
  const approved = s.projects
    .find((pr) => pr.id === 'p-approve')
    .appointments.find((a) => a.id === consultOut.result.appointment)
  assert.equal(approved.status, 'scheduled')
  assert.equal(viewBusiness(s, studio).business.bookings.length, bookingsBeforeApprove + 1)

  // ── 4. Exclusive flash claim race ──
  const claimBase = {
    type: 'project.claim',
    post: 'flash-exclusive',
    price: 400,
    amount: 100,
    checkout: 'test',
  }
  const flashRace = await Promise.allSettled([
    runAct(p, network, colA, { ...claimBase, requestId: randomUUID() }),
    runAct(p, network, colB, { ...claimBase, requestId: randomUUID() }),
  ])
  assert.equal(flashRace.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(String(flashRace.find((r) => r.status === 'rejected')?.reason?.message || ''), /sold out/i)

  s = await readNetwork(p, network)
  const flashPost = s.posts.find((post) => post.id === 'flash-exclusive')
  assert.equal(flashPost.claimCount, 1)
  assert.equal(s.projects.filter((pr) => pr.post === 'flash-exclusive').length, 1)

  // ── 5. Purchase + session replay, settlement ──
  const purchaseAction = {
    type: 'project.purchase',
    id: 'p-finance',
    requestId: 'hour-bank-once',
    minutes: 120,
    amount: 300,
    checkout: 'test',
  }
  await runAct(p, network, colA, purchaseAction)
  await assert.rejects(
    () => runAct(p, network, colA, purchaseAction),
    (e) => e instanceof StorageError || /already processed/i.test(String(e)),
  )

  const sessionAction = {
    type: 'project.session',
    id: 'p-finance',
    requestId: 'session-checkout-once',
    minutes: 90,
    used: 60,
    checkout: 'test',
  }
  const sessionRace = await Promise.allSettled([
    runAct(p, network, artist, sessionAction),
    runAct(p, network, artist, { ...sessionAction }),
  ])
  assert.equal(sessionRace.filter((r) => r.status === 'fulfilled').length, 1)

  const { result: agreeCreated } = await runAct(p, network, artist, {
    type: 'commercial.agreement',
    model: 'percentage',
    studio: studio.id,
    basisPoints: 3000,
    date: today(),
  })
  await runAct(p, network, artist, { type: 'commercial.grant', agreement: agreeCreated.id, enabled: true })
  await runAct(p, network, artist, {
    type: 'project.session',
    id: 'p-settle',
    requestId: 'session-earn-commission',
    minutes: 60,
    used: 0,
    chargeCents: 9_000,
    method: 'cash',
    checkout: 'test',
  })

  s = await readNetwork(p, network)
  assert.ok(commercialReport(viewCommercial(s, studio).commercial, {}).commissionCents > 0)
  const studioReport = commercialReport(viewCommercial(s, studio).commercial, {})
  await runAct(p, network, artist, {
    type: 'commercial.settle',
    agreement: agreeCreated.id,
    expectedCents: studioReport.commissionCents,
    amountCents: Math.floor(studioReport.commissionCents / 2),
    method: 'transfer',
    requestId: 'settle-partial-1',
  })
  s = await readNetwork(p, network)
  const dueAfterPartial = commercialReport(viewCommercial(s, studio).commercial, {}).dueCents
  const settlementsBeforeReplay = (s.studioSettlements || []).length
  const settleReplayResult = await runAct(p, network, artist, {
    type: 'commercial.settle',
    agreement: agreeCreated.id,
    expectedCents: studioReport.commissionCents,
    amountCents: Math.floor(studioReport.commissionCents / 2),
    method: 'transfer',
    requestId: 'settle-partial-1',
  })
  assert.match(settleReplayResult.result.message, /No money moved|already/i)
  s = await readNetwork(p, network)
  assert.equal((s.studioSettlements || []).length, settlementsBeforeReplay)
  await runAct(p, network, artist, {
    type: 'commercial.settle',
    agreement: agreeCreated.id,
    expectedCents: dueAfterPartial,
    amountCents: dueAfterPartial,
    method: 'transfer',
    requestId: 'settle-final-1',
  })
  s = await readNetwork(p, network)
  assert.equal(commercialReport(viewCommercial(s, studio).commercial, {}).dueCents, 0)
  assert.equal(projectFinance(s.projects.find((pr) => pr.id === 'p-finance')).bankMinutes, 60)

  // ── 6. Durability on a new pool ──
  fresh = pool(disposable.url, 2)
  const durable = await readNetwork(fresh, network)
  assert.equal(durable.projects.find((pr) => pr.id === 'p-control').appointments.length, 0)
  assert.equal(durable.posts.find((post) => post.id === 'flash-exclusive').claimCount, 1)
  assert.ok(Number.isFinite(financeReport(durable, artist, {}).totals.earnedCents))
  assert.ok(durable.users.some((u) => u.id === colC.id))
  } finally {
    if (fresh) await fresh.end()
    await p.end()
    await dropDisposableDatabase(disposable)
  }
})