/**
 * Account-scoped durable request IDs for financial writes. Stores only
 * account, actor, channel, scope key and requestId — never payloads.
 */
const STORE_KEY = 'backpiece.pending-operations'
const LEGACY_RETRY_KEY = 'backpiece.financial-retry'

/** Align with durable request IDs on the server (excludes notes and profile edits). */
export function isFinancialWrite(type) {
  return /^(project\.(purchase|session|pay|claim|collect|complete|offer|adjust|correct)|finance\.(record|correct)|commercial\.(settle|expense|document|agreement|grant)|stripe\.(pay|confirm|cancel|refund|retry|release))$/.test(
    type || '',
  )
}

export function financialChannel(type) {
  if (typeof type !== 'string') return 'workspace'
  return type.startsWith('commercial.') ? 'commercial' : 'workspace'
}

/** A possible conflict, NOT the identity of a sale. Only a UUID identifies a write. */
export function operationScope(type, fields = {}) {
  const ref = fields.id ?? fields.project ?? fields.payment ?? fields.agreement ?? fields.post ?? ''
  const purpose = fields.purpose ?? fields.kind ?? ''
  const offer = fields.offer ?? ''
  return [financialChannel(type), type, ref, purpose, offer].join('|')
}

export function sameFinancialScope(item, scope) {
  // Older clients appended a per-form intent, or omitted the flash post.
  const parts = item.scope.split('|').slice(0, 5)
  if (!parts[2] && parts[3]?.startsWith('flash')) {
    const current = scope.split('|')
    current[2] = ''
    return parts.join('|') === current.join('|')
  }
  return parts.join('|') === scope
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
  const raw = storage.getItem(STORE_KEY)
  return raw ? JSON.parse(raw) : {}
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

// Persist before handing the request to fetch. The app never resends this ID:
// recovery is read-only, even for identical forms or a negative lookup.
export function beginFinancialWrite(storage, account, actor, scope) {
  const requestId = crypto.randomUUID()
  const slot = `${scope}|${requestId}`
  markUncertain(storage, account, actor, slot, requestId)
  return { scope: slot, requestId }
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

// Old keys used the rotating viewer. Public actor IDs are unique, but demo
// role names are not: only adopt the exact viewer's demo slots.
export function recoveryAccount(storage, viewer, state) {
  purgeLegacyFinancialRetry(storage)
  const { me, demo, financialAccount } = state
  const account = financialAccount ? `account:${financialAccount}` : demo ? viewer : 'public'
  const key = accountKey(account, me)
  const all = readAll(storage)
  let changed = false
  for (const legacy of Object.keys(all)) {
    const [prior, actor] = legacy.split('\0')
    if (actor !== me || prior.startsWith('account:') || legacy === key) continue
    if (demo ? prior !== viewer : prior !== 'public' && !/^[a-f0-9]{64}$/.test(prior)) continue
    const target = all[key] ??= { scopes: {} }
    for (const [scope, slot] of Object.entries(all[legacy].scopes || {})) {
      const prefix = scope.split('|').slice(0, 5).join('|')
      target.scopes[`${prefix}|${slot.requestId}`] = { requestId: slot.requestId, uncertain: true }
    }
    delete all[legacy]
    changed = true
  }
  if (changed) writeAll(storage, all)
  return account
}

export function browserStorage() {
  return globalThis.localStorage
}