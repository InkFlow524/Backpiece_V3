import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { migrate } from '../scripts/migrate.mjs'

async function local() {
  if (process.env.CURSOR_APP_ID) throw new Error('Missing hosted database.')
  const db = new PGlite(process.env.BACKPIECE_DB || '.pglite')
  await db.transaction((tx) => migrate(tx))
  return db
}

// Use the same PostgreSQL semantics in the local WASM engine and the hosted pool.
export async function transaction(work) {
  if (!process.env.DATABASE_URL) {
    const db = await (globalThis.backpieceLocal ??= local())
    return db.transaction((tx) => work((q, p) => tx.query(q, p).then((r) => r.rows)))
  }
  const pool = (globalThis.backpiecePool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 }))
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await work((q, p) => client.query(q, p).then((r) => r.rows))
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally {
    client.release()
  }
}
