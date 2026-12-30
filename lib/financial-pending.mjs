/**
 * Account-scoped durable request IDs for financial writes. Stores only
 * viewer, actor, channel, scope key, requestId and uncertainty — never payloads.
 */
const STORE_KEY = 'backpiece.pending-operations'
const LEGACY_RETRY_KEY = 'backpiece.financial-retry'

/** Align with durable request IDs on the server (excludes notes and profile edits). */
export function isFinancialWrite(type) {
  return /^(project\.(purchase|session|pay|claim|collect|complete|offer|adjust|correct)|finance\.|commercial\.(settle|expense|document|agreement|grant)|stripe\.)/.test(
    type || '',
  )
}

export function financialChannel(type) {
  if (typeof type !== 'string') return 'workspace'
  return type.startsWith('commercial.') ? 'commercial' : 'workspace'
}

/** Stable scope across remounts; must not include amounts, ledger length, notes, or random intents. */
export function operationScope(type, fields = {}) {
  const ref = fields.id ?? fields.project ?? fields.payment ?? fields.agreement ?? ''
  const purpose = fields.purpose ?? fields.kind ?? ''
  const offer = fields.offer ?? ''
  return [financialChannel(type), type, ref, purpose, offer].join('|')
}

export function purgeLegacyFinancialRetry(storage) {
  try {
    storage.removeItem(LEGACY_RETRY_KEY)
  } catch {}
}

function accountKey(viewer, actor) {
  return `${viewer}\0${actor}`
}

function readAll(storage) {
  try {
    const raw = storage.getItem(STORE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function writeAll(storage, data) {
  storage.setItem(STORE_KEY, JSON.stringify(data))
}

function accountStore(storage, viewer, actor) {
  const key = accountKey(viewer, actor)
  const all = readAll(storage)
  if (!all[key]) all[key] = { scopes: {} }
  return { all, key, account: all[key] }
}

export function allocateRequestId(storage, viewer, actor, scope) {
  if (!viewer || !actor || !scope) return crypto.randomUUID()
  const { all, key, account } = accountStore(storage, viewer, actor)
  const existing = account.scopes[scope]
  if (existing?.requestId) return existing.requestId
  const requestId = crypto.randomUUID()
  account.scopes[scope] = { requestId, uncertain: false }
  all[key] = account
  writeAll(storage, all)
  return requestId
}

export function markUncertain(storage, viewer, actor, scope, requestId) {
  if (!viewer || !actor || !scope || !requestId) return
  const { all, key, account } = accountStore(storage, viewer, actor)
  account.scopes[scope] = { requestId, uncertain: true }
  all[key] = account
  writeAll(storage, all)
}

export function clearScope(storage, viewer, actor, scope) {
  if (!viewer || !actor || !scope) return
  const { all, key, account } = accountStore(storage, viewer, actor)
  delete account.scopes[scope]
  if (!Object.keys(account.scopes).length) delete all[key]
  writeAll(storage, all)
}

export function listPending(storage, viewer, actor, { uncertainOnly = false } = {}) {
  if (!viewer || !actor) return []
  const all = readAll(storage)
  const account = all[accountKey(viewer, actor)]
  if (!account?.scopes) return []
  return Object.entries(account.scopes)
    .filter(([, slot]) => !uncertainOnly || slot.uncertain)
    .map(([scope, slot]) => ({ scope, requestId: slot.requestId, uncertain: !!slot.uncertain }))
}

export function clearAccount(storage, viewer, actor) {
  if (!viewer || !actor) return
  const all = readAll(storage)
  delete all[accountKey(viewer, actor)]
  writeAll(storage, all)
}

export function clearAll(storage) {
  storage.removeItem(STORE_KEY)
}

/** Drop legacy plaintext retry payloads; keep other accounts' opaque pending IDs for recovery. */
export function retainOnlyAccount(storage, viewer, actor) {
  purgeLegacyFinancialRetry(storage)
  void viewer
  void actor
}

export function browserStorage() {
  if (typeof globalThis.localStorage === 'undefined') {
    const map = new Map()
    return {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    }
  }
  return globalThis.localStorage
}