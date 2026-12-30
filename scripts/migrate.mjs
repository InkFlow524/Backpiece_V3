import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

export async function migrate(db, hosted = false) {
  await db.query('create table if not exists schema_migrations(name text primary key)')
  const done = (await db.query('select name from schema_migrations')).rows.map((r) => r.name)
  for (const name of (await readdir('migrations')).filter((n) => n.endsWith('.sql')).sort()) {
    if (done.includes(name)) continue
    const text = await readFile(`migrations/${name}`, 'utf8')
    if (hosted) await db.query('begin')
    try {
      if (hosted) await db.query(text)
      else await db.exec(text)
      await db.query('insert into schema_migrations values ($1)', [name])
      if (hosted) await db.query('commit')
    } catch (e) {
      if (hosted) await db.query('rollback')
      throw e
    }
  }
}

async function main() {
  if (!process.env.DATABASE_URL) return
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query("set lock_timeout = '60s'")
    await client.query('select pg_advisory_lock(7272741)')
    await migrate(client, true)
  } finally {
    await client.end()
  }
}
if (process.argv[1]?.endsWith('scripts/migrate.mjs'))
  main().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
