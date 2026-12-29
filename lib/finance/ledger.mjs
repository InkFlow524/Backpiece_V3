import { now } from '../common.mjs'
import { apply, balances, flows, newAccount, terms } from './account.mjs'
import { base, completion, finalize, manualMethods, preview, sessionEvent, transaction } from './events.mjs'
import { check, integer, toCents } from './money.mjs'

// Some early records only carried aggregate time, or had unlinked money
// corrections. Keep unallocated cash as credit and the actual minutes as a
// separate opening lot rather than inventing a historical purchase rate.
function importOpening(p, a, rows) {
  if (!rows.length && p.paid) {
    const value = toCents(p.paid)
    const line = base(p, {
      id: `opening-credit:${p.id}`, author: p.artist, kind: 'payment', created: p.created, method: 'legacy',
    })
    apply(a, finalize({ ...line, legacy: true, author: '', cashCents: value, paymentCents: value }))
  }
  if (p.balance && (!rows.length || rows.some((r) => r.minutes == null))) {
    const minutes = p.balance - rows.reduce((sum, r) => sum + (r.minutes || 0), 0)
    if (minutes > 0) {
      const line = base(p, {
        id: `opening-time:${p.id}`, author: p.artist, kind: 'adjustment', created: p.created, method: 'legacy',
      })
      apply(a, finalize({ ...line, legacy: true, author: '', lotChanges: [{ lot: line.id, minutes, amountCents: 0 }] }))
    }
  }
}

function importLine(p, a, row, index) {
  const input = {
    ...row, id: row.id || `legacy:${p.id}:${index}`, author: row.author || p.artist, method: row.method || 'legacy',
    amountCents: row.amountCents ?? toCents(row.amount || 0), created: row.created || p.created,
  }
  const unlinked = (row.kind === 'correction' && !row.reverses) || (row.kind === 'purchase' && !row.minutes)
  const line = unlinked
    ? finalize({ ...base(p, input), paymentCents: input.amountCents, cashCents: input.amountCents })
    : transaction(p, a, input, true)
  apply(a, { ...row, ...line, author: row.author || '', legacy: true })
}

// V2: a session with no bank draw had no ledger row. Merge those sessions
// once, preserving existing IDs, timestamps and the order of equal-time rows.
// Reads do not migrate state; a write commits the entire validated result.
export function accountFor(p) {
  const a = newAccount()
  const sessions = new Map((p.sessions || []).map((s) => [s.id, s]))
  const rows = p.ledger || []
  importOpening(p, a, rows)
  const linked = new Set(rows.filter((r) => r.kind === 'session').map((r) => r.session))
  const missing = [...sessions.values()].filter((s) => !linked.has(s.id))
    .sort((x, y) => x.created.localeCompare(y.created))
  let next = 0
  function importSession(session, row) {
    const fields = { minutes: session.minutes, used: -(row?.minutes || 0) }
    const line = base(p, {
      id: `legacy-session:${session.id}`, kind: 'session', created: session.created,
      author: p.artist, session: session.id, appointment: session.appointment, ...row, method: 'legacy',
    })
    apply(a, { ...row, ...sessionEvent(line, preview(p, a, fields, true)), legacy: true })
  }
  for (const [index, row] of rows.entries()) {
    while (missing[next]?.created < row.created) importSession(missing[next++])
    if (row.version === 3) apply(a, row)
    else if (row.kind === 'session') {
      importSession(sessions.get(row.session) || { minutes: -row.minutes, id: row.session, created: row.created }, row)
    } else importLine(p, a, row, index)
  }
  while (next < missing.length) importSession(missing[next++])
  if (p.status === 'completed' && ![...a.entries.values()].some((r) => r.kind === 'completion')) {
    const last = p.sessions?.at(-1)
    const event = p.timeline?.find((e) => e.title === 'Project completed')
    const line = base(p, {
      id: `legacy-completion:${p.id}`, kind: 'completion', author: p.artist,
      session: last?.id, appointment: last?.appointment, method: 'legacy',
      created: event?.created || last?.created || p.updated || p.created,
    })
    apply(a, { ...completion(line, a), legacy: true })
  }
  return a
}

export function projectFinance(p) {
  const a = accountFor(p)
  const meta = { ...terms(p), id: p.id, status: p.status, title: p.title, created: p.created }
  return { ...meta, ...balances(meta, a), ...Object.fromEntries(flows.map((key) => [key, a[key]])) }
}

export function publicLedger(p, includeFees = false) {
  return [...accountFor(p).entries.values()].map(({ request, reference, idempotencyKey, ...line }) =>
    includeFees ? line : { ...line, feeCents: 0 })
}

function persist(p, a) {
  p.ledger = [...a.entries.values()]
  p.balance = a.minutes
  p.paid = a.paidCents / 100
}

export function migrateFinance(s) {
  for (const p of s.projects || []) persist(p, accountFor(p))
  return s
}

export function findTransaction(p, key, author) {
  if (!key) return
  return p.ledger?.find((e) => e.idempotencyKey === key && (!author || e.author === author))
}

function requestKey(input) {
  const key = input.idempotencyKey ?? input.requestId
  if (key !== undefined)
    check(typeof key === 'string' && key.trim() && key.length <= 255, 'Invalid transaction request ID.')
  return key
}

function replay(p, key, author, request) {
  const prior = findTransaction(p, key, author)
  check(!prior || prior.request === request, 'Transaction request ID already used with different details.')
  return prior
}

function append(p, a, line, key, request) {
  check(!a.entries.has(line.id), 'Duplicate transaction ID.')
  check(!key?.startsWith('bp:') || line.managed, 'Reserved payment request ID.')
  if (key) Object.assign(line, { idempotencyKey: key, request })
  apply(a, line)
  check(a.paidCents >= 0 && a.depositCents >= 0 && a.earnedCents >= 0 && a.tipCents >= 0,
    'This reversal would overdraw applied funds.')
  check(line.feeCents <= Math.max(0, line.cashCents), 'Fee exceeds the payment amount.')
  persist(p, a)
  return line
}

// Internal posting primitive. Network handlers must construct trusted fields
// (especially author, processor reference, method, fee and created) themselves.
export function postTransaction(p, input) {
  const key = requestKey(input)
  const request = JSON.stringify([
    input.kind, input.amountCents, input.minutes, input.method, input.note, input.reverses, input.refundOf,
    input.feeCents, input.reference, input.session, input.appointment, input.offer,
  ])
  const prior = replay(p, key, input.author, request)
  if (prior) return prior
  const a = accountFor(p)
  const line = transaction(p, a, input)
  const available = balances({ ...terms(p), status: p.status }, a)
  if (['deposit', 'payment', 'purchase'].includes(line.kind))
    check(line.paidCents <= available.balanceCents, 'Amount exceeds the remaining project balance.')
  if (line.kind === 'deposit')
    check(line.paidCents <= available.depositDueCents, 'Amount exceeds the remaining deposit.')
  if (line.kind === 'purchase')
    check(line.paidCents <= available.bankCapacityCents, 'Hour Bank purchase exceeds unearned project value.')
  if (line.kind === 'correction' && ['completed', 'cancelled'].includes(p.status))
    check(!line.minutes && !line.sessions, 'Cannot reopen sessions or Hour Bank time on a closed project.')
  return append(p, a, line, key, request)
}

export function previewSession(p, fields) {
  return preview(p, accountFor(p), fields)
}

export function checkoutSession(p, session, fields = {}) {
  const key = requestKey(fields)
  const request = JSON.stringify([
    'session', session.appointment, session.minutes, session.note, session.image, fields.used,
    fields.chargeCents, fields.depositAppliedCents, fields.paymentCents, fields.tipCents, fields.method, fields.finish,
  ])
  const prior = replay(p, key, p.artist, request)
  if (prior) return p.sessions.find((s) => s.id === prior.session)
  check(p.status === 'active', 'This project is not active.')
  check(session.id && !p.sessions.some((s) => s.id === session.id), 'Session already recorded.')
  check(manualMethods.includes(fields.method ?? 'other'), 'Choose a manual payment method.')
  const a = accountFor(p)
  const checkout = preview(p, a, { ...fields, minutes: session.minutes })
  const line = base(p, {
    author: p.artist, kind: 'session', created: session.created, method: fields.method,
    session: session.id, appointment: session.appointment, note: session.note,
  })
  append(p, a, sessionEvent(line, checkout), key, request)
  const recorded = { ...session, created: line.created, checkout: { ...checkout, transaction: line.id, method: line.method } }
  p.sessions.push(recorded)
  return recorded
}

export function finishProject(p, { author = p.artist, created = now() } = {}) {
  const a = accountFor(p)
  const previous = [...a.entries.values()].find((r) => r.kind === 'completion')
  if (previous) return previous
  check(author === p.artist && p.status === 'active' && a.sessions > 0, 'Record a session before completing the project.')
  check(!a.minutes, 'Resolve unused Hour Bank time before completing the project.')
  const last = p.sessions.at(-1)
  const line = base(p, { author, kind: 'completion', created, session: last.id, appointment: last.appointment })
  return append(p, a, completion(line, a))
}

export function actFinance(s, me, action) {
  const p = s.projects.find((project) => project.id === action.id)
  check(p && me.role === 'artist' && me.id === p.artist, 'Only the project artist can record payments.')
  const correcting = action.type === 'finance.correct'
  check(correcting || action.type === 'finance.record', 'Unknown finance action.')
  const key = requestKey(action)
  check(key, 'A transaction request ID is required.')
  const note = typeof action.note === 'string' && action.note.trim()
  check(note, 'Enter a transaction note.')
  const kind = correcting ? 'correction' : action.kind
  const method = action.method ?? 'other'
  check(manualMethods.includes(method), 'Choose a manual payment method.')
  check(correcting || ['payment', 'purchase', 'tip', 'deposit', 'adjustment', 'refund'].includes(kind),
    'Choose a manual transaction type.')
  const prior = findTransaction(p, key, me.id)
  if (!prior && !['correction', 'refund'].includes(kind)) {
    const statuses = kind === 'deposit' ? ['accepted', 'active'] :
      ['payment', 'tip'].includes(kind) ? ['active', 'completed'] : ['active']
    check(statuses.includes(p.status), 'This transaction is unavailable for the project.')
  }
  if (action.appointment) check(p.appointments.some((b) => b.id === action.appointment), 'Invalid appointment.')
  if (action.session) check(p.sessions.some((r) =>
    r.id === action.session && (!action.appointment || r.appointment === action.appointment)), 'Invalid session.')
  const line = postTransaction(p, {
    kind, author: me.id, note, method, idempotencyKey: key,
    appointment: action.appointment, session: action.session,
    amountCents: correcting ? undefined : action.amountCents, minutes: action.minutes,
    feeCents: correcting ? 0 : integer(action.feeCents ?? 0, 'fee cents'),
    reverses: correcting ? action.entry : undefined, refundOf: kind === 'refund' ? action.entry : undefined,
  })
  if (!prior) {
    const due = projectFinance(p).depositDueCents
    if (p.status === 'accepted' && !due) p.status = 'active'
    if (p.status === 'active' && line.depositCents < 0 && due && !p.sessions.length && !p.post)
      p.status = 'accepted'
    p.updated = line.created
  }
  return { id: p.id, entry: line.id, message: correcting ? 'Correction recorded' : 'Transaction recorded' }
}
