import { changes, decode, digest, snapshot, StorageError } from './records.mjs'

export { StorageError }
const snapshots = new WeakMap()

// Use one snapshot per domain read (READ COMMITTED). Acquire transaction
// locks *before* that statement, so a waiting request validates fresh state.
// Participants are resolved from stored projects, never trusted client roles.
async function coordinate(sql, network, actor, a) {
  const booking =
    /^(project\.book|project\.cancelAppointment|schedule\.(book|cancel|approve|decline|noShow|finishConsult))/.test(
      a.type || '',
    )
  const ids = [actor, a.id, a.project, a.post, a.user, a.studio, a.board, a.payment, a.target, a.code]
    .concat(booking ? [] : [a.artist, a.collector, a.client])
    .filter((id) => typeof id === 'string' && id)
  if (typeof a.handle === 'string') ids.push('handle:' + a.handle.trim().toLowerCase())
  // Always use the parent table: rows may live in payment_records, domain_records,
  // or another partition depending on when they were written.
  await sql(
    `with seed as (
       select jsonb_array_elements_text($2::jsonb) as id
     ), payment_refs as (
       select jsonb_array_elements_text(jsonb_build_array(payload->>'project',payload->>'post',payload->>'actor')) as id
       from network_records
       where network=$1 and collection='payments'
         and record_id in (select id from seed)
     ), project_people as (
       select payload->>'artist' as id from network_records
       where network=$1 and collection='projects' and record_id in (select id from seed)
       union
       select payload->>'collector' from network_records
       where network=$1 and collection='projects' and record_id in (select id from seed)
     ), resources as (
       select id from seed
       union select id from payment_refs where id is not null and id <> ''
       union select id from project_people where id is not null and id <> ''
       union
       select payload->>'author' from network_records
       where network=$1 and collection='posts' and record_id in (select id from seed)
     )
     select pg_advisory_xact_lock(lock_id) from (
       select distinct hashtextextended(jsonb_build_array($1::text,id)::text, 13) as lock_id
       from resources where id is not null order by lock_id
     ) ordered`,
    [network, JSON.stringify(ids)],
  )
}

// Explicit request IDs are durable. Older clients can repeat a purchase or
// unscheduled checkout deliberately; suppress identical immediate retries.
async function recordOperation(sql, network, actor, action) {
  if (!actor || !action) return
  const token = action.requestId ?? action.idempotencyKey
  // commercial.expense|agreement|document|settle participate when requestId is set;
  // without requestId, the 30s action-hash retry window still applies (internal callers).
  const financial =
    /^(project\.(purchase|session|pay|claim)|finance\.|commercial\.(settle|expense|document|agreement)|stripe\.)/.test(
      action.type,
    ) || action.type === 'stripe.settle'
  if (!financial && token == null) return
  if (token != null && (typeof token !== 'string' || !token || token.length > 256))
    throw new StorageError('Invalid request identifier.', 400)
  const operation = token == null
    ? 'retry:' + digest(JSON.stringify(action, Object.keys(action).sort()))
    : 'request:' + digest(token)
  const saved = await sql(
    `insert into network_operations(network,actor,operation,expires)
     values ($1,$2,$3,case when $4 then now()+interval '30 seconds' end)
     on conflict(network,actor,operation) do update set expires=excluded.expires
     where network_operations.expires <= now() returning operation`,
    [network, actor, operation, token == null],
  )
  if (!saved.length) throw new StorageError('This request was already processed. Refresh to see the result.')
  if (token == null) await sql('delete from network_operations where expires <= now()')
}

// Each batch checks the versions it read. A mismatch rolls back all writes,
// including side tables, and db.mjs reruns validation in a fresh transaction.
async function write(sql, network, { remove, update, insert }) {
  const source = `jsonb_to_recordset($2::jsonb) as incoming(
    collection text,parent_id text,record_id text,revision bigint,direction int,payload text)`
  const match = `r.network=$1 and r.collection=incoming.collection and r.parent_id=incoming.parent_id
    and r.record_id=incoming.record_id and r.revision=incoming.revision`
  async function batch(rows, query) {
    for (let i = 0; i < rows.length; i += 256) {
      const chunk = rows.slice(i, i + 256)
      const result = await sql(query, [network, JSON.stringify(chunk, (k, v) => typeof v === 'bigint' ? String(v) : v)])
      if (result.length !== chunk.length)
        throw Object.assign(new StorageError('Records changed. Please refresh and try again.'), { code: '40001' })
    }
  }
  try {
    await batch(remove, `delete from network_records r using ${source} where ${match} returning 1`)
    await batch(update, `update network_records r set payload=incoming.payload::jsonb,
      revision=nextval('record_revision') from ${source} where ${match} returning 1`)
    await batch(insert, `insert into network_records(network,collection,parent_id,record_id,position,payload)
      select $1,collection,parent_id,record_id,direction*nextval('record_order'),payload::jsonb from ${source}
      on conflict (network,collection,parent_id,record_id) do nothing returning 1`)
  } catch (error) {
    if (error.constraint === 'member_handle') throw new StorageError('That handle is taken.')
    throw error
  }
}

export async function createNetworkState(sql, network, state) {
  const created = await sql(
    `insert into networks(id,body,structured) values ($1,'{}',true)
     on conflict(id) do nothing returning id`, [network],
  )
  if (created.length) await write(sql, network, changes(state, new Map()))
}

async function ensureStructured(sql, network) {
  const [row] = await sql('select structured from networks where id=$1', [network])
  if (!row || row.structured) return !!row
  const [legacy] = await sql('select structured,body from networks where id=$1 for update', [network])
  if (!legacy) return false
  if (!legacy.structured) {
    const body = typeof legacy.body === 'string' ? JSON.parse(legacy.body) : legacy.body
    await write(sql, network, changes(body, new Map(), true))
    await sql("update networks set structured=true,body='{}' where id=$1", [network])
  }
  return true
}

export async function loadNetwork(sql, network, { actor, action } = {}) {
  if (!await ensureStructured(sql, network)) return null
  const writing = action && !['open','login','demo'].includes(action.type)
  if (writing) await coordinate(sql, network, actor, action)
  const rows = await sql(
    `select collection,parent_id,record_id,position::text,revision::text,payload
     from network_records where network=$1 order by network_records.position`, [network],
  )
  const before = snapshot(rows)
  const state = decode(rows)
  snapshots.set(state, { sql, network, before, actor, action })
  return state
}

// Sum committed increments, not max(record_revision): a delete has no row
// revision, and transactions can commit in a different order than nextval().
// Bound the number of counters without making every public writer lock one row.
export async function networkVersion(sql, network) {
  const [row] = await sql(
    `select coalesce(sum(revision),0)::text as version from storage_checkpoints
     where network=$1 and checkpoint like 'refresh:%'`, [network],
  )
  return BigInt(row.version)
}

export async function saveNetwork(sql, network, state) {
  const original = snapshots.get(state)
  if (!original || original.network !== network || original.sql !== sql)
    throw Error('Save requires the original state and transaction.')
  snapshots.delete(state)
  const delta = changes(state, original.before)
  if (!delta.insert.length && !delta.update.length && !delta.remove.length) return false
  await recordOperation(sql, network, original.actor, original.action)
  await write(sql, network, delta)
  // Only demo expiration uses this timestamp. Public writes never touch a
  // common network row, even to increment a version or update a timestamp.
  if (network !== 'public')
    await sql('update networks set updated=now() where id=$1', [network])
  await sql(
    `insert into storage_checkpoints(network,checkpoint,revision)
     values ($1,'refresh:' || (pg_backend_pid() % 64),1)
     on conflict(network,checkpoint) do update set revision=storage_checkpoints.revision+1`, [network],
  )
  return true
}
