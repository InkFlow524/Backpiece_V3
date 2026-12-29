import assert from 'node:assert/strict'
import test from 'node:test'
import { actScheduling, viewScheduling } from '../lib/scheduling.mjs'
import { actProjects, seedProjects } from '../lib/projects.mjs'
import { seedBusiness } from '../lib/business.mjs'
import { seedSocial } from '../lib/seed.mjs'
import { actFinance, projectFinance } from '../lib/finance/ledger.mjs'
import { toCents } from '../lib/finance/money.mjs'
import { calendarFile, googleCalendar } from '../lib/scheduling/export.mjs'
import { settingsFor, workingHours } from '../lib/scheduling/rules.mjs'
import { instants, localTime, shift, shiftMonth, weekdayIndex } from '../lib/scheduling/time.mjs'
import { calendarEntries, weekRange } from '../app/scheduling/prefs.js'

const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
const quote = { estimated: 4, price: 800, deposit: 100 }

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

test('prepaid hours cannot replace a refunded deposit at search, booking or hold approval', () => {
  const { s, user, schedule, get, unchanged } = fixture()
  const p = get('sleeve')
  const prefs = settingsFor(s, p.artist)
  prefs.tattoo.auto = false
  schedule('artist', 'schedule.settings', { settings: prefs })
  const fields = { id: p.id, minutes: 90, start: later(15000) }
  const hold = schedule('collector', 'project.book', fields)
  const transaction = (kind, amountCents, entry) => actFinance(s, user('artist'), {
    type: 'finance.record', kind, id: p.id, amountCents, entry, note: 'Deposit update', requestId: kind,
  })
  transaction('refund', 1, p.ledger.find(row => row.kind === 'deposit').id)
  assert.ok(p.paid > p.deposit)
  assert.equal(projectFinance(p).depositDueCents, 1)
  const approval = { id: p.id, appointment: hold.appointment }
  unchanged(() => schedule('artist', 'schedule.approve', approval), /deposit/)
  unchanged(() => schedule('studio', 'schedule.book', { ...fields, start: later(18000) }), /deposit/)
  unchanged(() => schedule('collector', 'schedule.openings', { ...fields, date: fields.start.slice(0, 10) }), /deposit/)
  schedule('collector', 'project.book', { ...fields, kind: 'consult', start: later(18000) })
  transaction('deposit', 1)
  schedule('artist', 'schedule.approve', approval)
  assert.equal(p.appointments.find(item => item.id === hold.appointment).status, 'scheduled')
})

test('artist local weekdays match the calendar in UTC+12 and beyond, including numeric form lengths', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:00:00Z') })
  const { s, schedule, get, unchanged } = fixture()
  const zone = 'Pacific/Auckland'
  const settings = { ...settingsFor(s, 'artist'), zone,
    weekly: [{ weekday: 2, start: '10:00', end: '12:00', kind: 'both' }] }
  schedule('artist', 'schedule.settings', { settings })
  const date = '2027-01-05' // Tuesday locally, Monday UTC for both visits
  assert.deepEqual(weekRange(date), { start: '2027-01-03', end: '2027-01-09' })
  const fields = { id: 'sleeve', minutes: '60' }
  const at = (day, time) => new Date(instants(day, time, zone)[0]).toISOString()
  unchanged(() => schedule('collector', 'schedule.book', { ...fields, start: at('2027-01-04', '10:00') }), /Outside/)
  const openings = () => schedule('collector', 'schedule.openings', { ...fields, date }).slots.map(slot => slot.start)
  assert.deepEqual(openings(), ['10:00', '10:30', '11:00'].map(time => at(date, time)))
  schedule('collector', 'schedule.book', { ...fields, start: at(date, '10:00') })
  assert.equal(get('sleeve').appointments.at(-1).minutes, 60)
  assert.deepEqual(openings(), [at(date, '11:00')])
})

test('calendar clamps month ends and groups reservations by each artist’s local day and week', () => {
  assert.equal(shiftMonth('2027-01-31', 1), '2027-02-28')
  assert.equal(shiftMonth('2028-03-31', -1), '2028-02-29')
  assert.equal(shiftMonth('2027-12-31', 1), '2028-01-31')
  const settings = { east: { zone: 'Pacific/Fiji' }, west: { zone: 'America/Denver' } }
  const projects = [
    { artist: 'east', appointments: [{ start: '2027-01-02T17:00:00Z', status: 'scheduled' }] },
    { artist: 'west', appointments: [{ start: '2027-01-02T21:00:00Z', status: 'pending' }] },
  ]
  const entries = view => calendarEntries(projects, settings, {
    focus: '2027-01-03', view, history: false, kindFilter: 'all',
  }).map(row => [row.zone, row.day])
  const sunday = ['Pacific/Fiji', '2027-01-03']
  assert.deepEqual(entries('day'), [sunday])
  assert.deepEqual(entries('week'), [sunday])
  assert.deepEqual(entries('month'), [sunday, ['America/Denver', '2027-01-02']])
})

test('fall-back openings include visits spanning the repeated hour; spring-gap series stay atomic', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') })
  const { schedule, unchanged, s } = fixture()
  const zone = 'America/Denver'
  const date = '2026-11-01'
  const settings = { ...settingsFor(s, 'artist'), zone,
    weekly: [{ weekday: 0, start: '00:00', end: '04:00', kind: 'both' }],
    exceptions: [{ type: 'blocked', from: date, to: date, start: '02:00', end: '04:00', kind: 'both' }] }
  schedule('artist', 'schedule.settings', { settings })
  const fields = { id: 'sleeve', minutes: 90 }
  const [first, second] = instants(date, '01:00', zone).map(time => new Date(time).toISOString())
  const slots = schedule('collector', 'schedule.openings', { ...fields, date }).slots.map(slot => slot.start)
  assert.ok(slots.includes(first))
  assert.ok(!slots.includes(second))
  schedule('collector', 'project.book', { ...fields, start: first })
  unchanged(() => schedule('artist', 'project.book', { ...fields, start: second }), /blocked/)
  const start = new Date(instants('2026-03-01', '02:30', zone)[0]).toISOString()
  unchanged(() => schedule('collector', 'project.book', { ...fields, start, repeat: 3 }), /Visit 2 of 3.*clock change/)
})

test('series booking rolls back every visit on mid-series conflict', () => {
  const { schedule, get, unchanged } = fixture()
  const p = get('sleeve')
  const count = p.appointments.length
  const date = tuesdayIn('America/Denver')
  const first = new Date(instants(date, '12:00', 'America/Denver')[0]).toISOString()
  const second = new Date(instants(shift(date, 14), '12:00', 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: p.id, start: second, minutes: 90, note: 'Hold slot' })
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
    /Visit 2 of 3.*overlaps.*No visits were booked/,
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
      weekly: [{ weekday: weekdayIndex(guestDay), start: '09:00', end: '12:00', kind: 'consult' }],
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
  const { schedule, get, unchanged, s, user } = fixture()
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
  const approval = { id: p.id, appointment: move.appointment }
  unchanged(() => schedule('collector', 'schedule.approve', approval), /authorized studio/)
  unchanged(() => schedule('studio2', 'schedule.approve', approval), /unavailable/)
  unchanged(() => schedule('artist', 'schedule.book', { ...approval, minutes: 45, start: later(17000) }), /pending/)
  const studio = viewScheduling(s, user('studio')).scheduling
  assert.doesNotMatch(JSON.stringify(studio), /Locked|Move|Undertow|weekly|ledger/)
  const calendar = calendarFile(studio.projects.find(row => row.id === p.id).appointments)
  assert.ok(calendar.includes(orig.id))
  assert.ok(!calendar.includes(move.appointment))
  unchanged(
    () => schedule('collector', 'project.book', { id: p.id, start: original, minutes: 45, kind: 'consult', note: 'Clash' }),
    /overlaps/,
  )
  schedule('artist', 'schedule.approve', { id: p.id, appointment: move.appointment, note: 'Ok' })
  assert.equal(orig.status, 'cancelled')
})

test('collector waitlist is private, reversible and cleared only for that collector on tattoo confirmation', () => {
  const { s, schedule, unchanged, user } = fixture()
  const rows = actor => viewScheduling(s, user(actor)).scheduling.waitlist.map(row => row.id)
  const join = actor => schedule(actor, 'schedule.join', { artist: 'artist', text: 'Weekdays' })
  for (const actor of ['artist', 'studio']) unchanged(() => join(actor), /Only collectors/)
  const other = join('collector2')
  const mine = join('collector')
  unchanged(() => join('collector'), /already/)
  for (const actor of ['artist2', 'studio', 'collector2']) {
    unchanged(() => schedule(actor, 'schedule.leave', mine), /unavailable/)
  }
  assert.deepEqual(rows('artist'), [other.id, mine.id])
  assert.deepEqual(rows('collector'), [mine.id])
  assert.deepEqual(rows('studio'), [])
  const settings = settingsFor(s, 'artist')
  settings.tattoo.auto = false
  schedule('artist', 'schedule.settings', { settings })
  const fields = { id: 'sleeve', start: later(12000), minutes: 90 }
  schedule('collector', 'project.book', { ...fields, kind: 'consult', start: later(11000) })
  const hold = schedule('collector', 'project.book', fields)
  assert.deepEqual(rows('collector'), [mine.id])
  schedule('artist', 'schedule.approve', { id: fields.id, appointment: hold.appointment })
  assert.deepEqual(rows('collector'), [])
  assert.deepEqual(rows('artist'), [other.id])
  schedule('collector2', 'schedule.leave', other)
  assert.deepEqual(rows('artist'), [])
  s.blocks = [{ owner: 'artist', user: 'collector' }]
  unchanged(() => join('collector'), /unavailable/)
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