import { createHash } from 'node:crypto'

export class StorageError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

export const digest = (value) => createHash('sha256').update(value).digest('hex')
const key = (collection, parent, id) => JSON.stringify([collection, parent, id])
const fields = '@fields'
const child = 'project.'

// The domain still sees plain JS arrays. Split every top-level list and every
// project sub-list, including future extensions. Empty lists must survive too.
export function decode(rows) {
  const state = Object.fromEntries(
    rows.filter((r) => r.collection === fields).map((r) => [r.record_id, r.payload]),
  )
  const projects = new Map()
  for (const row of rows) {
    const { collection, record_id: id, payload } = row
    if (collection === fields || collection.startsWith(child)) continue
    if (!Array.isArray(state[collection])) state[collection] = []
    state[collection].push(payload)
    if (collection === 'projects') projects.set(id, payload)
  }
  for (const { collection, parent_id: parent, payload } of rows) {
    if (!collection.startsWith(child)) continue
    const project = projects.get(parent)
    const name = collection.slice(child.length)
    if (!project?.[name]) project[name] = []
    project[name].push(payload)
  }
  return state
}

// Capture the original JSON before attaching child records to their parents.
export function snapshot(rows) {
  return new Map(rows.map(({ collection, parent_id, record_id, payload, revision, position }) => [
    key(collection, parent_id, record_id),
    {
      collection,
      parent_id,
      record_id,
      payload: JSON.stringify(payload),
      revision: BigInt(revision),
      position: BigInt(position),
    },
  ]))
}

function records(state) {
  const lists = []
  const meta = []
  function split(collection, parent_id, list) {
    const counts = new Map()
    const rows = list.map((item) => {
      // V2 client notes, for example, had no id. Preserve duplicate values
      // and never inject a synthetic property into the domain representation.
      let id = item?.id
      if (id == null || id === '') {
        const hash = digest(JSON.stringify(item))
        const count = counts.get(hash) || 0
        counts.set(hash, count + 1)
        id = `@${hash}:${count}`
      }
      const record_id = String(id)
      let payload = item
      if (collection === 'projects') {
        payload = { ...item }
        for (const [name, value] of Object.entries(item)) {
          if (!Array.isArray(value)) continue
          split(child + name, record_id, value)
          payload[name] = []
        }
      }
      return { collection, parent_id, record_id, payload: JSON.stringify(payload) }
    })
    lists.push(rows)
  }
  for (const [name, value] of Object.entries(state)) {
    if (value === undefined) continue
    if (name === fields || name.startsWith(child)) throw Error('Reserved storage collection.')
    const list = Array.isArray(value)
    if (list) split(name, '', value)
    meta.push({ collection: fields, parent_id: '', record_id: name, payload: JSON.stringify(list ? [] : value) })
  }
  // Metadata has no ordering semantics.
  return [...lists, ...meta.map((r) => [r])]
}

// Existing rows keep their positions on the normal append/unshift/delete
// paths. Only a deliberate sort or interior insertion reorders a whole list.
export function changes(state, before, migrating = false) {
  const seen = new Set()
  const insert = [], update = []
  for (const list of records(state)) {
    let first = -1, last = -1, position, reordered = false
    for (const [i, row] of list.entries()) {
      const k = key(row.collection, row.parent_id, row.record_id)
      if (seen.has(k)) throw new StorageError('This record already exists.')
      seen.add(k)
      const old = before.get(k)
      if (!old) continue
      if (first === -1) first = i
      else if (last !== i - 1 || old.position <= position) reordered = true
      last = i
      position = old.position
    }
    const prepend = []
    for (const [i, row] of list.entries()) {
      const old = before.get(key(row.collection, row.parent_id, row.record_id))
      if (old && !reordered && old.payload === row.payload) continue
      if (!migrating && Buffer.byteLength(row.payload) > 1024 * 1024)
        throw new StorageError('This individual record is too large. Split it into smaller entries.', 413)
      if (old) row.revision = old.revision
      if (reordered || !old) row.direction = i < first && !reordered ? -1 : 1
      if (row.direction === -1) prepend.push(row)
      else if (old && !reordered) update.push(row)
      else insert.push(row)
    }
    insert.push(...prepend.reverse())
  }
  const remove = [...before].filter(([k]) => !seen.has(k)).map(([, row]) => row)
  // A reordering replaces only the rows whose versions were just checked.
  for (const row of insert) if (row.revision) remove.push(row)
  return { insert, update, remove }
}
