import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const tables = [
  'schema_migrations',
  'networks',
  'network_records',
  'network_operations',
  'accounts',
  'sessions',
  'media',
  'attempts',
  'storage_backups',
  'private_files',
  'storage_checkpoints',
]

export const SCHEMA_TAG = 'backpiece-storage-v3'

const deleteOrder = [
  'network_records',
  'network_operations',
  'private_files',
  'storage_checkpoints',
  'sessions',
  'media',
  'attempts',
  'networks',
  'accounts',
  'storage_backups',
  'schema_migrations',
]

function hash(content) {
  return createHash('sha256').update(content).digest('hex')
}

export async function collect(sql, extra = []) {
  const dump = { schema: SCHEMA_TAG, created: new Date().toISOString(), tables: {} }
  for (const name of [...tables, ...extra]) {
    try {
      dump.tables[name] = await sql(`select * from ${name}`)
    } catch {
      // Optional tables appear only after later migrations.
    }
  }
  dump.checksum = hash(JSON.stringify(dump.tables))
  return dump
}

export async function writeBackup(path, dump) {
  await mkdir(dirname(path), { recursive: true })
  const body = JSON.stringify(dump)
  await writeFile(path, body)
  return { path, bytes: Buffer.byteLength(body), checksum: hash(body) }
}

export async function readBackup(path) {
  const dump = JSON.parse(await readFile(path, 'utf8'))
  if (dump.schema !== SCHEMA_TAG) throw new Error('Unsupported backup format.')
  const tablesChecksum = hash(JSON.stringify(dump.tables))
  if (dump.checksum !== tablesChecksum) throw new Error('Backup checksum mismatch.')
  return dump
}

function keep(row, name, filter) {
  if (!filter) return true
  if (name === 'networks') return filter.has(row.id)
  if (row.network) return filter.has(row.network)
  return true
}

async function insertRow(sql, name, row) {
  const cols = Object.keys(row)
  const params = cols.map((_, i) => `$${i + 1}`)
  await sql(`insert into ${name} (${cols.join(',')}) values (${params.join(',')})`, cols.map((c) => row[c]))
}

export async function restore(sql, dump, { networks = null } = {}) {
  const filter = Array.isArray(networks) ? new Set(networks) : null
  for (const name of deleteOrder) {
    if (!dump.tables[name]) continue
    if (!filter) await sql(`delete from ${name}`)
    else if (name === 'networks')
      await sql(`delete from networks where id = any($1)`, [Array.from(filter)])
    else if (name === 'network_records' || name === 'media' || name === 'sessions' || name === 'network_operations')
      await sql(`delete from ${name} where network = any($1)`, [Array.from(filter)])
    else await sql(`delete from ${name}`)
  }
  const insertOrder = [...deleteOrder].reverse()
  for (const name of insertOrder) {
    const rows = dump.tables[name] || []
    for (const row of rows) {
      if (!keep(row, name, filter)) continue
      await insertRow(sql, name, row)
    }
  }
}