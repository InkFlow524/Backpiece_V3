import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { migrate } from '../scripts/migrate.mjs'
import { StorageError } from './storage/records.mjs'

async function local() {
  if (process.env.CURSOR_APP_ID) throw new Error('Missing hosted database.')
  const building = process.env.npm_lifecycle_event === 'build' || process.env.NEXT_PHASE === 'phase-production-build'
  const db = new PGlite(building ? undefined : process.env.BACKPIECE_DB || '.pglite')
  try {
    await db.transaction((tx) => migrate(tx))
    return db
  } catch (error) {
    await db.close().catch(() => {})
    throw error
  }
}

async function run(work) {
  const url = process.env.DATABASE_URL?.trim()
  if (!url) {
    const db = await (globalThis.backpieceLocal ??= local().catch((error) => {
      globalThis.backpieceLocal = undefined
      throw error
    }))
    return db.transaction((tx) => work((q, p) => tx.query(q, p).then((r) => r.rows)))
  }
  const pool = (globalThis.backpiecePool ??= new pg.Pool({ connectionString: url, max: 5 }))
  const client = await pool.connect()
  let discard = false
  try {
    await client.query('begin isolation level read committed')
    const result = await work((q, p) => client.query(q, p).then((r) => r.rows))
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback').catch(() => { discard = true })
    throw e
  } finally {
    client.release(discard)
  }
}

// Only retry a known-aborted transaction, never an ambiguous commit. Keep
// provider calls and other external effects outside the transaction callback.
export async function transaction(work) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run(work)
    } catch (error) {
      if (!['40001', '40P01'].includes(error.code)) throw error
      if (attempt >= 3) throw new StorageError('Records changed. Please refresh and try again.')
    }
  }
}
