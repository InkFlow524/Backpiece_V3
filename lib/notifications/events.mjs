import { projectFinance } from '../finance.mjs'
import { blocked, canViewPost, hidden, postMediaReadyForAudience } from '../privacy.mjs'
import { afterQuiet } from './preferences.mjs'

const hour = 3600000
const day = 24 * hour
const live = p => !['cancelled', 'declined'].includes(p.status)

function balancesFor(p) {
  try {
    const f = projectFinance(p)
    return { depositDueCents: f.depositDueCents, balanceCents: f.balanceCents }
  } catch {
    const depositDue = p.status === 'accepted' ? Math.max(0, (p.deposit ?? 0) - (p.paid ?? 0)) : 0
    return {
      depositDueCents: depositDue * 100,
      balanceCents: Math.max(0, ((p.price ?? 0) - (p.paid ?? 0)) * 100),
    }
  }
}
const available = post => post.kind === 'flash' && post.privacy !== 'private' &&
  !post.claimedBy && (!post.limit || (post.claimCount || 0) < post.limit)

function flashFollowers(s, post) {
  return s.users.find(u => u.id === post.author)?.followers || []
}

/** Flash is published for notifications (moderation met); independent of who follows today. */
export function flashPublishable(s, post) {
  return available(post) && !hidden(s, 'post', post.id) && !hidden(s, 'user', post.author) &&
    postMediaReadyForAudience(s, post)
}

// Only trusted changes to domain records can create deliveries. Never accept a
// destination, route, template, timestamp or event identifier from the client.
export function notificationSnapshot(s) {
  return {
    notices: new Set(s.notifications.map(n => n.id)),
    messages: new Set(s.messages.map(m => m.id)),
    flash: new Set(s.posts.filter(p => flashPublishable(s, p)).map(p => p.id)),
    projects: new Map(s.projects.map(p => [p.id, {
      status: p.status, sessions: p.sessions.length, ledger: new Set(p.ledger.map(line => line.id)),
      aftercare: p.aftercare.length, timeline: p.timeline.length,
      appointments: new Map(p.appointments.map(item => [item.id, item.status])),
    }])),
  }
}

function reminder(p, item) {
  const kind = item.kind === 'consult' ? 'consult' : 'appointment'
  return {
    kind, key: `${kind}:${item.id}`, route: `project/${p.id}`, related: item.id,
    starts: item.start, expires: Date.parse(item.start),
  }
}

function followup(p, item, kind) {
  return {
    kind, key: `${kind}:${item.id}`, route: `project/${p.id}`, related: item.id,
    starts: item.created, actor: p.collector,
  }
}

export function upcoming(s, actor) {
  const events = []
  for (const p of s.projects) {
    if (!live(p) || ![p.artist, p.collector].includes(actor)) continue
    for (const item of p.appointments) {
      if (item.status === 'scheduled' && Date.parse(item.start) > Date.now())
        events.push({ ...reminder(p, item), actor })
    }
    const session = p.sessions.at(-1)
    if (session && actor === p.collector) {
      events.push(followup(p, session, 'checkin'), followup(p, session, 'healed'))
    }
  }
  return events
}

export function timing(event, settings, now) {
  let due = now
  let expires = event.expires || now + day
  if (event.kind === 'consult' || event.kind === 'appointment') {
    due = Date.parse(event.starts) - settings.leadHours * hour
    // A last-minute confirmation already informs the recipient of the visit.
    if (due < now) return
  } else if (event.kind === 'healed' || event.kind === 'checkin') {
    due = Date.parse(event.starts) + (event.kind === 'healed' ? settings.healDays : 1) * day
    if (due < now) return
    expires = due + 7 * day
  }
  due = afterQuiet(due, settings)
  if (due < expires) return { due, expires }
}

export function collectEvents(s, me, before) {
  const events = []
  const cancel = []
  const send = (actor, kind, source, route, extra) =>
    events.push({ actor, kind, key: `${kind}:${source}`, route, ...extra })
  for (const p of s.projects) {
    const prev = before.projects.get(p.id)
    const route = `project/${p.id}`
    const both = [p.artist, p.collector]
    const other = both.filter(id => id !== me.id)
    const changes = p.timeline.slice(prev?.timeline || 0)
    // Migrating an old ledger can insert rows at the beginning or middle.
    // Those are not new payments, even though the length has changed.
    const ledger = p.ledger.filter(line => !prev?.ledger.has(line.id) && !line.legacy && line.method !== 'legacy')
    const sessions = p.sessions.slice(prev?.sessions || 0)
    const startCount = events.length
    if (!prev || prev.status !== p.status) {
      if (p.status === 'requested') send(p.artist, 'request', p.id, route)
      const changeId = changes.at(-1)?.id || ledger.at(-1)?.id || p.id
      if (p.status === 'accepted' && balancesFor(p).depositDueCents > 0) send(p.collector, 'deposit', changeId, route)
      if (p.status === 'active') for (const id of other) send(id, 'confirmed', changeId, route)
      if (!live(p)) {
        for (const id of other) send(id, 'cancelled', p.id, route)
        cancel.push(...p.sessions.map(x => x.id))
      }
    }
    for (const item of p.appointments) {
      const prior = prev?.appointments.get(item.id)
      if (prior === item.status) continue
      if (item.status === 'scheduled') {
        for (const id of both) {
          send(id, item.replaces ? 'changed' : 'confirmed', item.id, route,
            { starts: item.start, related: item.id, expires: Date.parse(item.start) })
          events.push({ ...reminder(p, item), actor: id })
        }
      } else if (item.status === 'pending') {
        send(p.artist, 'request', item.id, route, { related: item.id, expires: Date.parse(item.start) })
      } else {
        cancel.push(item.id)
        if (item.status !== 'cancelled') continue
        if (!item.replacement && live(p))
          for (const id of other) send(id, 'cancelled', item.id, route)
        if (prior !== 'scheduled' || Date.parse(item.start) <= Date.now()) continue
        for (const row of s.waitlist || []) {
          if (row.owner === p.artist && row.client === row.joinedBy && row.client !== p.collector)
            send(row.client, 'waitlist', item.id, 'schedule', { related: row.id, expires: Date.parse(item.start) })
        }
      }
    }
    for (const line of ledger) {
      if (line.cashCents || ['deposit', 'payment', 'purchase', 'tip', 'refund'].includes(line.kind))
        for (const id of both) send(id, 'payment', line.id, route)
    }
    const balances = balancesFor(p)
    if (balances.balanceCents > 0 && (sessions.length || (p.status === 'completed' && prev?.status !== 'completed')))
      send(p.collector, 'balance', sessions.at(-1)?.id || p.id, route)
    for (const item of p.aftercare.slice(prev?.aftercare || 0))
      send(p.collector, 'aftercare', item.id, route)
    if (sessions.length) {
      const last = p.sessions.at(-1)
      if (prev?.sessions) cancel.push(p.sessions[prev.sessions - 1].id)
      events.push(followup(p, last, 'checkin'), followup(p, last, 'healed'))
    }
    if (changes.length && !events.slice(startCount).some(e => other.includes(e.actor) && !['healed', 'checkin'].includes(e.kind)))
      for (const id of other) send(id, 'project', changes.at(-1).id, route)
  }
  for (const m of s.messages) {
    if (before.messages.has(m.id)) continue
    // Intake creates a system thread alongside the booking itself.
    if (m.project && !before.projects.has(m.project)) continue
    send(m.to, 'message', m.id, `messages/${m.from}`, { related: m.id })
  }
  for (const post of s.posts) {
    if (!flashPublishable(s, post) || before.flash.has(post.id)) continue
    for (const id of flashFollowers(s, post)) {
      if (canViewPost(s, id, post)) send(id, 'flash', post.id, `post/${post.id}`, { related: post.id })
    }
  }
  // Replace only newly generated legacy notices owned by this outbox, keeping
  // pre-upgrade notifications and other social/business alerts intact.
  s.notifications = s.notifications.filter(n =>
    before.notices.has(n.id) || !/^(project\/|messages\/|schedule$)/.test(n.route))
  return { events, cancel }
}

// Recheck visibility against current domain data at dispatch, not just enqueue.
export function visible(s, actor, kind, route, related) {
  if (hidden(s, 'user', actor)) return false
  const id = route.split('/')[1]
  if (kind === 'flash') {
    const post = s.posts.find(p => p.id === id)
    return !!post && available(post) && canViewPost(s, actor, post) &&
      !!s.users.find(u => u.id === post.author)?.followers.includes(actor)
  }
  if (kind === 'waitlist') {
    const row = s.waitlist?.find(row => row.id === related && row.client === actor && row.joinedBy === actor)
    return !!row && !blocked(s, actor, row.owner) && !hidden(s, 'user', row.owner)
  }
  if (kind === 'message') return !blocked(s, actor, id) && !hidden(s, 'user', id) && !hidden(s, 'message', related) &&
    s.messages.some(m => m.id === related && m.from === id && m.to === actor)
  const p = s.projects.find(p => p.id === id && [p.artist, p.collector].includes(actor))
  if (!p || hidden(s, 'user', p.artist) || hidden(s, 'user', p.collector) || blocked(s, p.artist, p.collector)) return false
  if (['consult', 'appointment'].includes(kind)) return live(p) &&
    p.appointments.some(item => item.id === related && item.status === 'scheduled' && Date.parse(item.start) > Date.now())
  if (['healed', 'checkin'].includes(kind)) return live(p) && p.sessions.at(-1)?.id === related &&
    (kind !== 'healed' || !p.materials.some(m => !m.private && m.kind === 'healed' && m.created >= p.sessions.at(-1).created))
  const balances = balancesFor(p)
  if (kind === 'balance') return live(p) && balances.balanceCents > 0
  if (kind === 'deposit') return p.status === 'accepted' && balances.depositDueCents > 0
  if (kind === 'request') return related
    ? p.appointments.some(item => item.id === related && item.status === 'pending')
    : p.status === 'requested'
  return true
}
