import { uid } from '../common.mjs'
import { canContact } from '../privacy.mjs'
import { checkHours, occupied, settingsFor, workingHours } from '../scheduling/rules.mjs'
import { clock, day, instants, localTime, shift } from '../scheduling/time.mjs'

function stamp(start, zone) {
  return new Date(start).toLocaleString('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

function reminders({ s, me, q, now, today, zone, report, projects, client, name }) {
  const draft = report === 'draft'
  const next = /\bnext\b/.test(q)
  const target = q.includes('today') ? today : shift(today, 1)
  const slots = projects
    .filter((p) => !client || p.collector === client)
    .flatMap((p) =>
      p.appointments
        .filter(
          (a) =>
            a.status === 'scheduled' &&
            (next ? Date.parse(a.start) > now : localTime(a.start, zone).date === target),
        )
        .map((a) => ({ p, a })),
    )
    .sort((x, y) => Date.parse(x.a.start) - Date.parse(y.a.start))
    .slice(0, next ? 1 : undefined)
  const common = {
    scope: `${next ? `Next after ${stamp(now, zone)}` : target} · ${zone}${client ? ` · ${name(client)}` : ''}`,
    source: 'Schedule',
    route: 'schedule',
  }
  if (!slots.length) return { ...common, answer: 'No scheduled appointments found.' }
  if (!draft)
    return {
      ...common,
      answer: `${slots.length} confirmed appointment${slots.length === 1 ? '' : 's'}`,
      details: slots.map(({ p, a }) => [
        `${name(p.collector)} · ${p.title}`,
        `${stamp(a.start, zone)} · ${a.minutes} min`,
      ]),
    }
  // Match business.approve: never generate an unsendable draft for an
  // unconfirmed, past or non-active booking. Approval validates it again.
  const ready = slots.filter(
    ({ p, a }) => p.status === 'active' && Date.parse(a.start) > now && canContact(s, me.id, p.collector),
  )
  const drafts = ready.slice(0, 12).map(({ p, a }) => ({
    id: uid(),
    appointment: a.id,
    project: p.id,
    start: a.start,
    client: p.collector,
    status: 'pending',
    text: `Hi ${name(p.collector).split(' ')[0]}, a quick reminder about your appointment on ${stamp(a.start, zone)}. Please let me know if you need to make any changes. See you soon! — ${me.name}`,
  }))
  return {
    ...common,
    drafts,
    answer: drafts.length
      ? `${drafts.length} reminder${drafts.length === 1 ? '' : 's'} for review`
      : 'No appointments eligible for reminders.',
    explanation: [
      'Each reminder needs your approval before it can be sent.',
      slots.length > ready.length && 'Only future, active bookings with messaging available qualify.',
      ready.length > drafts.length && 'Showing the first 12. Choose a client to narrow the list.',
    ]
      .filter(Boolean)
      .join(' '),
  }
}

function gaps({ s, me, projects, now, q }) {
  const prefs = settingsFor(s, me.id)
  const { zone, tattoo } = prefs
  const start = localTime(now, zone).date
  const first = q.includes('tomorrow') ? shift(start, 1) : start
  const last = /today|tomorrow/.test(q) ? first : shift(first, 6)
  const base = { scope: `${first} – ${last} · ${zone}`, source: 'Schedule', route: 'schedule' }
  const busy = projects.flatMap((p) =>
    p.appointments
      .filter((a) => a.status === 'scheduled' || a.status === 'pending')
      .map((a) => occupied(prefs, a)),
  )
  if (!s.scheduling?.[me.id]) {
    // Legacy calendars have no opening or closing time. Only report gaps
    // bounded by two actual reservations on the same day.
    const details = []
    let end = 0
    for (const [from, to] of busy.sort((a, b) => a[0] - b[0])) {
      const date = localTime(from, zone).date
      if (end > now && end < from && date >= first && date <= last && localTime(end, zone).date === date)
        details.push([stamp(end, zone), `${Math.floor((from - end) / 60000)} min`])
      end = Math.max(end, to)
    }
    return {
      ...base,
      details,
      answer: details.length
        ? `${details.length} gap${details.length === 1 ? '' : 's'} between bookings`
        : 'No gaps between same-day bookings.',
      explanation:
        'Only gaps between confirmed and pending reservations are shown. Set working hours to check open days and off-peak slots.',
    }
  }
  const minutes = Math.max(tattoo.min, Math.min(60, tattoo.max))
  const details = []
  for (let date = first; date <= last; date = shift(date, 1)) {
    // Use the schedule's half-hour candidate grid and its actual eligibility
    // checks. This is artist capacity, not availability for a specific client.
    candidate: for (const w of workingHours(prefs, date, 'tattoo')) {
      for (let at = w.from + tattoo.before; at + minutes + tattoo.after <= w.to; at += 30) {
        for (const start of instants(date, clock(at), zone)) {
          if (start <= now) continue
          const item = { start: new Date(start).toISOString(), minutes, kind: 'tattoo' }
          const [from, to] = occupied(prefs, item)
          if (busy.some(([a, b]) => a < to && b > from)) continue
          try {
            checkHours(prefs, item)
          } catch {
            continue
          }
          details.push([stamp(start, zone), `${minutes} min`])
          break candidate
        }
      }
    }
  }
  return {
    ...base,
    details,
    answer: details.length
      ? `${details.length} day${details.length === 1 ? '' : 's'} with openings`
      : `No ${minutes}-minute openings`,
    explanation:
      'First available tattoo slot each day, allowing for requests, breaks and buffers. Check client availability before booking.',
  }
}

export function calendarAnswer(context) {
  const { report, projects, name, now, zone, today } = context
  if (report === 'bookings' || report === 'draft') return reminders(context)
  if (report === 'gaps') return gaps(context)
  const active = projects.filter((p) => p.status === 'active')
  const source = 'Projects'
  const route = 'projects'
  if (report === 'noAppointment') {
    const booked = new Set(
      projects
        .filter((p) => p.appointments.some((a) => a.status === 'scheduled' && Date.parse(a.start) > now))
        .map((p) => p.collector),
    )
    const needing = new Map()
    for (const p of active) {
      if (booked.has(p.collector)) continue
      const names = needing.get(p.collector) || []
      names.push(p.title)
      needing.set(p.collector, names)
    }
    return {
      source,
      route,
      answer: `${needing.size} client${needing.size === 1 ? '' : 's'} without a next appointment`,
      details: [...needing].map(([id, titles]) => [name(id), titles.join(', ')]),
      explanation: 'Active projects only. Pending requests are not confirmed bookings.',
    }
  }
  if (report === 'inactive') {
    const details = []
    for (const p of active) {
      const last = p.sessions.reduce(
        (max, entry) => Math.max(max, Date.parse(entry.created)),
        Date.parse(p.created),
      )
      const days = Math.floor((now - last) / day)
      if (days >= 60)
        details.push([`${p.title} · ${name(p.collector)}`, `${days} days · ${localTime(last, zone).date}`])
    }
    return {
      source,
      route,
      details,
      answer: `${details.length} active project${details.length === 1 ? '' : 's'} without a session in 60 days`,
      explanation: `Elapsed since the last session, or project creation if none, as of ${today}.`,
    }
  }
}
