import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export class BackupError extends Error {
  constructor(message) {
    super(message)
    this.name = 'BackupError'
  }
}

const tables = [
  'schema_migrations',
  'networks',
  'network_records',
  'network_operations',
  'accounts',
  'evaluation_owner',
  'account_tokens',
  'sessions',
  'media',
  'attempts',
  'notification_preferences',
  'notification_events',
  'storage_backups',
  'private_files',
  'storage_checkpoints',
]

export const SCHEMA_TAG = 'backpiece-storage-v3'

// Child tables before parents; evaluation_owner before accounts on delete.
const deleteOrder = [
  'notification_events',
  'notification_preferences',
  'network_records',
  'network_operations',
  'private_files',
  'storage_checkpoints',
  'sessions',
  'account_tokens',
  'media',
  'attempts',
  'evaluation_owner',
  'networks',
  'accounts',
  'storage_backups',
  'schema_migrations',
]

const insertOrder = [
  'schema_migrations',
  'accounts',
  'evaluation_owner',
  'networks',
  'attempts',
  'media',
  'account_tokens',
  'sessions',
  'storage_checkpoints',
  'private_files',
  'network_operations',
  'network_records',
  'notification_preferences',
  'notification_events',
  'storage_backups',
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

async function assertOwnerRestoreSafe(sql, dump, { allowOwnerReset = false } = {}) {
  if (allowOwnerReset) return
  const live = await sql('select account_id::text as account_id from evaluation_owner where singleton is true limit 1')
  const backup = dump.tables.evaluation_owner?.[0]
  const liveId = live[0]?.account_id
  const backupId = backup?.account_id
  if (liveId && backupId && liveId !== backupId)
    throw new BackupError(
      'Restore would replace the evaluation owner account. Operator must reissue owner access instead.',
    )
  if (liveId && !backupId)
    throw new BackupError(
      'Backup has no evaluation_owner row but this database already has a claimed owner. Refusing fail-open restore.',
    )
}

/**
 * After restore: revoke auth material and in-flight notification dispatch only.
 * Durable `request:*` rows in network_operations are restored from backup so
 * charges, hour-bank purchases and commercial writes cannot replay. Ephemeral
 * `retry:*` rows (30s window) are discarded. Provider activity after the backup
 * snapshot (Stripe webhooks, email/SMS) must be reconciled out of band — IDs
 * inside restored network state remain the authority for in-app dedupe.
 */
export async function finalizeRestore(sql) {
  await sql('delete from account_tokens')
  await sql('delete from sessions')
  await sql('delete from network_operations where expires is not null')
  await sql(
    `update notification_events set status='cancelled'
     where status in ('queued','sending')`,
  )
}

/**
 * Restore a backup into an isolated or operator-controlled database.
 * Default: restores network_operations (durable dedupe) but not sessions/tokens.
 * Recovery: reissue invites via privacy operator CLI; owner via bootstrap/redeem; users sign in fresh.
 */
export async function restore(sql, dump, { networks = null, preserveSecrets = false, allowOwnerReset = false } = {}) {
  await assertOwnerRestoreSafe(sql, dump, { allowOwnerReset })
  const filter = Array.isArray(networks) ? new Set(networks) : null
  for (const name of deleteOrder) {
    if (!dump.tables[name] && !tables.includes(name)) continue
    if (!filter) await sql(`delete from ${name}`)
    else if (name === 'networks')
      await sql(`delete from networks where id = any($1)`, [Array.from(filter)])
    else if (
      ['network_records', 'media', 'sessions', 'network_operations', 'notification_preferences', 'notification_events'].includes(
        name,
      )
    )
      await sql(`delete from ${name} where network = any($1)`, [Array.from(filter)])
    else if (name !== 'accounts' && name !== 'evaluation_owner' && name !== 'account_tokens') await sql(`delete from ${name}`)
    else if (!filter) await sql(`delete from ${name}`)
  }
  const skipOnInsert = new Set()
  if (!preserveSecrets) skipOnInsert.add('account_tokens').add('sessions')
  for (const name of insertOrder) {
    if (skipOnInsert.has(name)) continue
    const rows = dump.tables[name] || []
    for (const row of rows) {
      if (!keep(row, name, filter)) continue
      await insertRow(sql, name, row)
    }
  }
  if (!preserveSecrets) await finalizeRestore(sql)
}