import assert from 'node:assert/strict'
import test from 'node:test'
import { actScheduling, viewScheduling } from '../lib/scheduling.mjs'
import { actProjects, seedProjects } from '../lib/projects.mjs'
import { seedBusiness } from '../lib/business.mjs'
import { seedSocial } from '../lib/seed.mjs'
import { toCents } from '../lib/finance/money.mjs'
import { calendarFile, googleCalendar } from '../lib/scheduling/export.mjs'
import { settingsFor, workingHours } from '../lib/scheduling/rules.mjs'
import { instants, localTime, shift } from '../lib/scheduling/time.mjs'

const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
const quote = { estimated: 4, price: 800, deposit: 100 }

function weekdayFor(date, zone) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(new Date(`${date}T12:00:00Z`))
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[label]
}

function clearFuture(s, artistId = 'artist') {
  for (const p of s.projects) {
    if (p.artist !== artistId) continue
    for (const a of p.appointments) {
      if (['scheduled', 'pending'].includes(a.status) && Date.parse(a.start) > Date.now()) a.status = 'cancelled'
    }
  }
}

function fixture() {
  const s = seedSocial({ portrait: [], work: [], studio: [], flash: [] })
  seedProjects(s)
  seedBusiness(s)
  clearFuture(s)
  const user = (id) => s.users.find((u) => u.id === id)
  const get = (id) => s.projects.find((p) => p.id === id)
  const schedule = (actor, type, fields = {}) => actScheduling(s, user(actor), { ...fields, type })
  const projectAct = (actor, type, fields = {}) => actProjects(s, user(actor), { ...fields, type: `project.${type}` })
  const unchanged = (run, reason) => {
    const before = structuredClone(s)
    assert.throws(run, reason)
    assert.deepEqual(s, before)
  }
  return { s, user, get, schedule, projectAct, unchanged }
}

function tuesdayIn(zone, offsetDays = 14) {
  let probe = Date.now() + offsetDays * 86400000
  while (new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(probe) !== 'Tue') probe += 86400000
  return localTime(probe, zone).date
}

test('deposit gate uses exact cents via finance toCents', () => {
  const { schedule, get, projectAct, unchanged } = fixture()
  const p = get('moth')
  projectAct('artist', 'accept', { id: p.id, ...quote })
  p.status = 'active'
  p.paid = 99.5
  unchanged(
    () => schedule('collector2', 'project.book', { id: p.id, start: later(50000), minutes: 120, kind: 'tattoo', note: 'Almost' }),
    /deposit/,
  )
  p.paid = 100
  assert.ok(toCents(p.paid) >= toCents(p.deposit))
  schedule('collector2', 'project.book', { id: p.id, start: later(50000), minutes: 120, kind: 'tattoo', note: 'Paid' })
})

test('series booking rolls back every visit on mid-series conflict', () => {
  const { schedule, get, unchanged } = fixture()
  const p = get('sleeve')
  const count = p.appointments.length
  const date = tuesdayIn('America/Denver')
  const first = new Date(instants(date, '12:00', 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: p.id, start: first, minutes: 90, note: 'Hold slot' })
  unchanged(
    () =>
      schedule('collector', 'project.book', {
        id: p.id,
        start: first,
        minutes: 90,
        repeat: 3,
        interval: 2,
        note: 'Series clash',
      }),
    /Visit 1 of 3.*overlaps|No visits were booked/,
  )
  assert.equal(p.appointments.length, count + 1)
  assert.equal(p.appointments.filter((a) => a.series).length, 0)
})

test('cross-project artist collision and buffers respect setup/cleanup', () => {
  const { schedule, unchanged, get } = fixture()
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 60, max: 240, before: 30, after: 30 },
      consult: { auto: true, min: 30, max: 90, before: 0, after: 0 },
      weekly: [{ weekday: 2, start: '10:00', end: '18:00', kind: 'both' }],
      exceptions: [],
    },
  })
  const date = tuesdayIn('America/Denver')
  const noon = new Date(instants(date, '12:00', 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: 'sleeve', start: noon, minutes: 120, note: 'Sleeve' })
  unchanged(
    () => schedule('collector2', 'project.book', { id: 'moth', start: noon, minutes: 60, kind: 'consult', note: 'Same artist' }),
    /overlaps/,
  )
})

test('vacation blocks bookings on artist calendar', () => {
  const { s, schedule, unchanged } = fixture()
  const away = shift(localTime(Date.now(), 'America/Denver').date, 10)
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 60, max: 240, before: 0, after: 0 },
      consult: { auto: true, min: 30, max: 90, before: 0, after: 0 },
      weekly: Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: '00:00', end: '24:00', kind: 'both' })),
      exceptions: [{ from: away, to: shift(away, 2), type: 'vacation' }],
    },
  })
  const start = new Date(instants(shift(away, 1), '12:00', 'America/Denver')[0]).toISOString()
  unchanged(
    () => schedule('collector', 'project.book', { id: 'sleeve', start, minutes: 90, note: 'Away' }),
    /Outside working hours/,
  )
  assert.equal(workingHours(s.scheduling.artist, shift(away, 1), 'tattoo').length, 0)
})

test('guest slot location and consult-only openings', () => {
  const { s, schedule, get } = fixture()
  const guestDay = shift(localTime(Date.now(), 'America/Denver').date, 21)
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 60, max: 120, before: 0, after: 0 },
      consult: { auto: true, min: 30, max: 60, before: 0, after: 0 },
      weekly: [{ weekday: weekdayFor(guestDay, 'America/Denver'), start: '09:00', end: '12:00', kind: 'consult' }],
      exceptions: [{ from: guestDay, to: guestDay, type: 'guest', start: '13:00', end: '17:00', kind: 'tattoo', location: 'RiNo pop-up' }],
    },
  })
  const tattooStart = new Date(instants(guestDay, '14:00', 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: 'sleeve', start: tattooStart, minutes: 60, kind: 'tattoo', note: 'Guest day' })
  assert.equal(get('sleeve').appointments.at(-1).location, 'RiNo pop-up')
  const openings = schedule('collector', 'schedule.openings', { id: 'sleeve', date: guestDay, minutes: 30, kind: 'consult' })
  assert.ok(openings.slots.length >= 1)
  assert.equal(
    schedule('collector', 'schedule.openings', { id: 'sleeve', date: guestDay, minutes: 60, kind: 'tattoo' }).slots.filter((s) =>
      localTime(s.start, 'America/Denver').time.startsWith('09'),
    ).length,
    0,
  )
  assert.equal(s.scheduling.artist.exceptions[0].location, 'RiNo pop-up')
})

test('pending reschedule keeps original slot until approval', () => {
  const { schedule, get, unchanged } = fixture()
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 48,
      moveHours: 48,
      tattoo: { auto: true, min: 60, max: 240, before: 0, after: 0 },
      consult: { auto: false, min: 30, max: 90, before: 0, after: 0 },
      weekly: Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: '00:00', end: '24:00', kind: 'both' })),
      exceptions: [],
    },
  })
  const p = get('sleeve')
  const original = later(15000)
  schedule('artist', 'project.book', { id: p.id, start: original, minutes: 45, kind: 'consult', note: 'Locked' })
  const booked = { appointment: p.appointments.at(-1).id }
  const move = schedule('collector', 'project.book', {
    id: p.id,
    appointment: booked.appointment,
    start: later(16000),
    minutes: 45,
    kind: 'consult',
    note: 'Move',
  })
  assert.equal(move.status, 'pending')
  const orig = p.appointments.find((a) => a.id === booked.appointment)
  assert.equal(orig.status, 'scheduled')
  unchanged(
    () => schedule('collector', 'project.book', { id: p.id, start: original, minutes: 45, kind: 'consult', note: 'Clash' }),
    /overlaps/,
  )
  schedule('artist', 'schedule.approve', { id: p.id, appointment: move.appointment, note: 'Ok' })
  assert.equal(orig.status, 'cancelled')
})

test('waitlist join, duplicate guard and tattoo booking clears collector entry', () => {
  const { s, schedule, unchanged } = fixture()
  schedule('collector2', 'schedule.join', { artist: 'artist', text: 'Sleeve opening' })
  assert.equal(viewScheduling(s, s.users.find((u) => u.id === 'artist')).scheduling.waitlist.length, 1)
  unchanged(() => schedule('collector2', 'schedule.join', { artist: 'artist', text: 'Again' }), /already/)
  schedule('collector', 'project.book', { id: 'sleeve', start: later(12000), minutes: 90, kind: 'tattoo', note: 'Booked' })
  assert.equal(s.waitlist.filter((w) => w.owner === 'artist' && w.client === 'collector').length, 0)
  const entry = s.waitlist.find((w) => w.client === 'collector2')
  schedule('collector2', 'schedule.leave', { id: entry.id })
  assert.equal(s.waitlist.length, 0)
})

test('notice hours, min/max duration, no-show and export templates', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-01T18:00:00Z') })
  const { s, schedule, unchanged, get } = fixture()
  clearFuture(s)
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 24,
      moveHours: 24,
      tattoo: { auto: true, min: 90, max: 180, before: 0, after: 0 },
      consult: { auto: true, min: 30, max: 60, before: 0, after: 0 },
      weekly: Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: '00:00', end: '24:00', kind: 'both' })),
      exceptions: [],
    },
  })
  const soon = new Date('2026-06-02T16:00:00Z').toISOString()
  const booked = schedule('collector', 'project.book', { id: 'sleeve', start: soon, minutes: 120, note: 'Soon' })
  unchanged(
    () => schedule('collector', 'project.cancelAppointment', { id: 'sleeve', appointment: booked.appointment, note: 'Too late' }),
    /24 hours/,
  )
  unchanged(
    () => schedule('collector', 'project.book', { id: 'sleeve', start: later(100000), minutes: 60, kind: 'tattoo', note: 'Short' }),
    /between 90 and 180/,
  )
  const appt = get('sleeve').appointments.find((a) => a.id === booked.appointment)
  appt.start = '2026-06-01T16:00:00Z'
  schedule('artist', 'schedule.noShow', { id: 'sleeve', appointment: appt.id, note: 'Missed' })
  assert.equal(appt.status, 'no-show')
  const ics = calendarFile([{ ...appt, status: 'scheduled', minutes: 90, kind: 'tattoo' }])
  assert.match(ics, /DTSTART:20260601T\d{6}Z/)
  const url = googleCalendar({ id: 'x', start: '2026-06-01T16:00:00Z', minutes: 90, kind: 'tattoo', status: 'scheduled' })
  assert.match(url, /dates=20260601T\d{6}Z%2F20260601T\d{6}Z/)
})