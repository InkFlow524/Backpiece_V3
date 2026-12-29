/**
 * Disposable PostgreSQL for acceptance tests only.
 * Never drops schema unless BACKPIECE_PG_URL is set and differs from DATABASE_URL,
 * or BACKPIECE_PG_ALLOW_DROP=1 is set on a dedicated test instance.
 */
import pg from 'pg'
import { migrate } from '../scripts/migrate.mjs'

export function testPgConfig() {
  const url = process.env.BACKPIECE_PG_URL?.trim() || ''
  if (url) return { connectionString: url }
  const socket = process.env.BACKPIECE_PG_SOCKET?.trim()
  const database = process.env.BACKPIECE_PG_DATABASE?.trim()
  if (socket && database) {
    return {
      host: socket,
      port: Number(process.env.BACKPIECE_PG_PORT || 5432),
      user: process.env.BACKPIECE_PG_USER || process.env.USER,
      database,
    }
  }
  return null
}

function assertDisposablePg(config) {
  const url = config.connectionString || ''
  if (url && !/^postgres(ql)?:\/\//.test(url)) throw new Error('BACKPIECE_PG_URL must be a postgres connection string.')
  if (!url && !config.database) throw new Error('Configure BACKPIECE_PG_URL or BACKPIECE_PG_SOCKET with BACKPIECE_PG_DATABASE.')
  const appUrl = process.env.DATABASE_URL?.trim()
  const appDb =
    appUrl &&
    process.env.BACKPIECE_PG_DATABASE &&
    appUrl.includes(`/${process.env.BACKPIECE_PG_DATABASE}`)
  if (appUrl && (appUrl === url || appDb) && process.env.BACKPIECE_PG_ALLOW_DROP !== '1') {
    throw new Error(
      'Refusing destructive PG tests: test database matches DATABASE_URL. Use a disposable database name.',
    )
  }
  if (process.env.BACKPIECE_PG_ALLOW_DROP !== '1') {
    throw new Error(
      'Set BACKPIECE_PG_ALLOW_DROP=1 only on a dedicated disposable Postgres (not the running app database).',
    )
  }
}

export function testPgEnabled() {
  try {
    const config = testPgConfig()
    if (!config) return false
    assertDisposablePg(config)
    return true
  } catch {
    return false
  }
}

export function testPool(max = 4) {
  const config = testPgConfig()
  if (!config) throw new Error('No disposable Postgres configured for tests.')
  assertDisposablePg(config)
  return new pg.Pool({ ...config, max })
}

/** Removed: tests must CREATE/DROP a disposable database per run (see storage-postgres.test.mjs). Never DROP SCHEMA public. */
export async function migrateFresh() {
  throw new Error(
    'migrateFresh is removed. Set BACKPIECE_PG_ISOLATED=1 and BACKPIECE_PG_URL to a maintenance DB; tests create bp_t_* databases.',
  )
}

export async function withTx(p, work) {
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