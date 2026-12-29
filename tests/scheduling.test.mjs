import assert from 'node:assert/strict'
import test from 'node:test'
import { actScheduling, checkProjectClosure, viewScheduling } from '../lib/scheduling.mjs'
import { actProjects, seedProjects, viewProjects } from '../lib/projects.mjs'
import { seedBusiness } from '../lib/business.mjs'
import { seedSocial } from '../lib/seed.mjs'
import { calendarFile, googleCalendar } from '../lib/scheduling/export.mjs'
import { checkHours, readSettings, settingsFor, workingHours } from '../lib/scheduling/rules.mjs'
import { instants, localTime, shift } from '../lib/scheduling/time.mjs'

const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
const quote = { estimated: 4, price: 800, deposit: 100 }

function fixture() {
  const s = seedSocial({ portrait: [], work: [], studio: [], flash: [] })
  seedProjects(s)
  seedBusiness(s)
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

test('legacy artists stay open with separate consult and tattoo rules', () => {
  const { schedule, get } = fixture()
  schedule('collector2', 'project.book', { id: 'moth', start: later(2880), minutes: 45, kind: 'consult', note: 'Sketch review' })
  assert.equal(get('moth').appointments.at(-1).kind, 'consult')
  assert.equal(settingsFor({ scheduling: {} }, 'artist').tattoo.auto, true)
})

test('buffers, overlap and out-of-hours return clean errors', () => {
  const { s, schedule, projectAct, unchanged, get } = fixture()
  for (const item of get('sleeve').appointments.filter((a) => a.status === 'scheduled')) {
    item.status = 'cancelled'
  }
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 60, max: 240, before: 15, after: 15 },
      consult: { auto: true, min: 30, max: 90, before: 0, after: 0 },
      weekly: [{ weekday: 2, start: '11:00', end: '17:00', kind: 'both' }],
      exceptions: [],
    },
  })
  const project = get('sleeve')
  let probe = Date.now() + 86400000
  while (new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', weekday: 'short' }).format(probe) !== 'Tue') {
    probe += 86400000
  }
  const date = localTime(probe, 'America/Denver').date
  const start = new Date(instants(date, '12:00', 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: project.id, start, minutes: 120, note: 'Midday session' })
  unchanged(
    () => schedule('collector', 'project.book', { id: project.id, start, minutes: 120, note: 'Overlap' }),
    /overlaps/,
  )
  const early = new Date(instants(date, '10:30', 'America/Denver')[0]).toISOString()
  unchanged(
    () => schedule('collector', 'project.book', { id: project.id, start: early, minutes: 60, note: 'Too early' }),
    /Outside working hours/,
  )
  assert.equal(project.appointments.filter((a) => a.status === 'scheduled').length, 1)
  assert.equal(s.scheduling.artist.revision, 1)
})

test('vacation and approval workflows hold slots without ledger writes', () => {
  const { schedule, get, projectAct, unchanged } = fixture()
  const project = get('moth')
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 24,
      moveHours: 24,
      tattoo: { auto: false, min: 60, max: 240, before: 0, after: 0 },
      consult: { auto: true, min: 30, max: 90, before: 0, after: 0 },
      weekly: Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: '00:00', end: '24:00', kind: 'both' })),
      exceptions: [{ from: shift(localTime(Date.now(), 'America/Denver').date, 30), to: shift(localTime(Date.now(), 'America/Denver').date, 32), type: 'vacation' }],
    },
  })
  const start = later(2880)
  const booked = schedule('collector2', 'project.book', { id: project.id, start, minutes: 60, kind: 'consult', note: 'Consult first' })
  assert.equal(booked.status, 'scheduled')
  unchanged(
    () => schedule('collector2', 'project.book', { id: project.id, start: later(5760), minutes: 120, kind: 'tattoo', note: 'Too soon' }),
    /not active/,
  )
  projectAct('artist', 'accept', { id: project.id, ...quote })
  projectAct('collector2', 'pay', { id: project.id, amount: 100, purpose: 'deposit', checkout: 'test' })
  const req = schedule('collector2', 'project.book', { id: project.id, start: later(90000), minutes: 120, kind: 'tattoo', note: 'Full session' })
  assert.equal(req.status, 'pending')
  schedule('artist', 'schedule.approve', { id: project.id, appointment: get(project.id).appointments.at(-1).id, note: 'Approved' })
  assert.equal(get(project.id).appointments.at(-1).status, 'scheduled')
  assert.equal(get(project.id).paid, 100)
})

test('multi-visit booking is all-or-nothing and export stays private', () => {
  const { schedule, get } = fixture()
  const project = get('sleeve')
  const start = later(10080)
  const wall = localTime(Date.parse(start), 'America/Denver')
  const first = new Date(instants(wall.date, wall.time, 'America/Denver')[0]).toISOString()
  schedule('collector', 'project.book', { id: project.id, start: first, minutes: 90, repeat: 3, interval: 2, note: 'Series' })
  const series = project.appointments.filter((a) => a.series)
  assert.equal(series.length, 3)
  assert.equal(series[0].count, 3)
  const ics = calendarFile(series)
  assert.match(ics, /BEGIN:VCALENDAR/)
  assert.doesNotMatch(ics, /Undertow|Alex/)
  assert.match(googleCalendar(series[0]), /calendar\.google\.com/)
})

test('view hides private availability and enforces project closure guards', () => {
  const { s, user, get, schedule } = fixture()
  const artistView = viewScheduling(s, user('artist'))
  const collectorView = viewScheduling(s, user('collector'))
  assert.ok(artistView.scheduling.settings.artist.weekly)
  assert.equal(collectorView.scheduling.settings.artist.weekly, undefined)
  const project = get('sleeve')
  schedule('collector', 'project.book', { id: project.id, start: later(20000), minutes: 60, kind: 'consult', note: 'Pending close' })
  project.appointments.at(-1).status = 'pending'
  assert.throws(() => checkProjectClosure(s, user('artist'), project, 'project.complete'), /pending/)
  schedule('artist', 'schedule.decline', { id: project.id, appointment: project.appointments.at(-1).id, note: 'Decline' })
  assert.equal(viewProjects(s, user('collector')).projects.length, 2)
})

test('settings revision conflicts and DST folds are surfaced', (t) => {
  // Seeded visit is five days later; keep it inside the Sunday hours below.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-03T18:00:00Z') })
  const { s, schedule, unchanged } = fixture()
  schedule('artist', 'schedule.settings', {
    settings: {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 15, max: 720, before: 0, after: 0 },
      consult: { auto: true, min: 15, max: 720, before: 0, after: 0 },
      weekly: [{ weekday: 0, start: '09:00', end: '17:00', kind: 'both' }],
      exceptions: [],
    },
  })
  unchanged(
    () =>
      schedule('artist', 'schedule.settings', {
        settings: {
          revision: 0,
          zone: 'America/Denver',
          cancelHours: 0,
          moveHours: 0,
          tattoo: { auto: true, min: 15, max: 720, before: 0, after: 0 },
          consult: { auto: true, min: 15, max: 720, before: 0, after: 0 },
          weekly: [],
          exceptions: [],
        },
      }),
    /Availability changed/,
  )
  const springForward = '2026-03-08'
  assert.equal(instants(springForward, '02:30', 'America/Denver').length, 0)
  const folds = instants('2026-11-01', '01:30', 'America/Denver')
  assert.equal(folds.length, 2)
  assert.equal(workingHours(settingsFor(s, 'artist'), springForward, 'tattoo').length, 1)
  readSettings(
    {
      revision: 1,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { auto: true, min: 15, max: 720, before: 0, after: 0 },
      consult: { auto: true, min: 15, max: 720, before: 0, after: 0 },
      weekly: [{ weekday: 0, start: '09:00', end: '17:00', kind: 'both' }],
      exceptions: [],
    },
    settingsFor(s, 'artist'),
  )
})