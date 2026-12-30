import assert from 'node:assert/strict'
import test from 'node:test'
import {
  actBusiness,
  canManageAppointments,
  markRemindersRead,
  registerBusiness,
  reminderNotifications,
  seedBusiness,
  viewBusiness,
} from '../lib/business.mjs'
import { actProjects, viewProjects } from '../lib/projects.mjs'

const date = (offset) => new Date(Date.now() + offset * 86400000).toISOString()
const person = (id, role, name) => ({
  id,
  role,
  name,
  handle: id,
  bio: '',
  location: '',
})
function fixture() {
  const artist = person('artist', 'artist', 'Ren Ito')
  const other = person('independent', 'artist', 'June Park')
  const client = person('collector', 'collector', 'Alex Morgan')
  const studio = person('studio', 'studio', 'Still Life')
  const project = {
    id: 'project',
    artist: artist.id,
    collector: client.id,
    title: 'Botanical sleeve',
    created: date(-100),
    status: 'active',
    paid: 300,
    price: 1200,
    deposit: 100,
    balance: 135,
    appointments: [
      {
        id: 'booked',
        start: date(1),
        status: 'scheduled',
        minutes: 90,
        note: 'Private detail',
      },
      { id: 'old', start: date(1), status: 'cancelled', minutes: 90 },
    ],
    timeline: [],
    notes: [{ note: 'Private preparation' }],
    materials: [],
    ledger: [
      {
        id: 'deposit',
        kind: 'deposit',
        author: client.id,
        amount: 100,
        created: date(0),
      },
      {
        id: 'block',
        kind: 'purchase',
        author: client.id,
        amount: 200,
        minutes: 135,
        created: date(0),
      },
      {
        id: 'duplicate',
        kind: 'payment',
        author: client.id,
        amount: 100,
        created: date(0),
      },
      {
        id: 'correction',
        kind: 'correction',
        author: client.id,
        amount: -100,
        note: 'Duplicate',
        reverses: 'duplicate',
        created: date(0),
      },
    ],
    sessions: [{ id: 'session', minutes: 90, created: date(-61) }],
  }
  const s = {
    users: [artist, other, client, studio],
    projects: [project],
    messages: [],
    notifications: [],
    uploads: [],
  }
  seedBusiness(s)
  const act = (me, type, args = {}) => actBusiness(s, me, { type: `business.${type}`, ...args })
  const ask = (question, params = {}) => {
    act(artist, 'ask', { question, ...params })
    return viewBusiness(s, artist).business.history[0]
  }
  return { s, artist, other, client, studio, project, act, ask }
}

test('assistant answers use the artist’s current ledger, sessions and appointments', () => {
  const { s, other, artist, project, ask, client } = fixture()
  s.projects.push({
    ...project,
    id: 'unrelated',
    artist: other.id,
    title: 'Other work',
  })
  const schedule = ask('Who is booked tomorrow?').answer
  assert.match(schedule, /Alex Morgan · Botanical sleeve/)
  assert.doesNotMatch(schedule, /Other work/)
  assert.match(ask('Which clients have outstanding balances?').answer, /Alex Morgan · \$900/)
  assert.match(
    ask('How many prepaid hours does this client have?', { client: client.id }).answer,
    /2 prepaid hours and 15 minutes/,
  )
  assert.match(ask('How many hours does Alex Morgan have?').answer, /15 minutes/)
  assert.match(ask('How much did I earn this month?').answer, /\$300 received/)
  assert.match(
    ask('Which projects haven’t had a session in 60 days?').answer,
    /Botanical sleeve · Alex Morgan · 61 days/,
  )
  actProjects(s, artist, {
    type: 'project.session',
    id: project.id,
    minutes: 60,
    used: 60,
    note: 'Linework',
  })
  assert.match(ask('Inactive projects').answer, /No active/)
  assert.equal(viewBusiness(s, artist).business.clients[0].prepaid, 75)
  assert.deepEqual(viewBusiness(s, other).business.history, [])
  assert.equal(viewBusiness(s, client).business, undefined)
  assert.equal(s.messages.length, 0)
})

test('local tomorrow and month boundaries honor the supplied time zone', (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-03-01T05:00:00Z'),
  })
  const { ask, project } = fixture()
  const timeZone = 'America/Denver'
  project.appointments[0].start = '2026-03-01T18:00:00Z'
  project.ledger.push({
    id: 'additional',
    author: 'collector',
    amount: 50,
    kind: 'payment',
    created: '2026-02-28T17:00:00Z',
  })
  assert.match(ask('Who is booked tomorrow?', { timeZone }).answer, /11:00 AM MST/)
  assert.match(ask('Who is booked tomorrow?').answer, /No scheduled/)
  assert.match(ask('Revenue this month', { timeZone }).answer, /\$350/)
  assert.match(ask('Revenue this month').answer, /\$300/)
  assert.throws(() => ask('Schedule', { timeZone: 'invalid' }), /time zone/)
})

test('draft creation is private and explicit approval sends the reviewed text exactly once', () => {
  const { s, artist, other, client, studio, act, ask } = fixture()
  const item = ask('Draft a reminder for tomorrow’s appointment.')
  assert.equal(item.drafts.length, 1)
  assert.equal(s.notifications.length, 0)
  assert.equal(s.messages.length, 0)
  const payload = {
    id: item.id,
    draft: item.drafts[0].id,
    text: 'Updated message',
    client: studio.id,
  }
  assert.throws(() => act(artist, 'approve', payload), /Approve/)
  assert.throws(() => act(other, 'approve', { ...payload, approved: true }), /unavailable/)
  assert.throws(() => act(client, 'ask', { question: 'Revenue?' }), /artists/)
  assert.throws(() => act(studio, 'approve', { ...payload, approved: true }), /artists/)
  act(artist, 'approve', { ...payload, approved: true })
  assert.equal(s.messages[0].to, client.id)
  assert.equal(s.messages[0].text, payload.text)
  assert.equal(s.notifications[0].to, client.id)
  assert.throws(() => act(artist, 'approve', { ...payload, approved: true }), /already handled/)
  assert.equal(s.messages.length, 1)
})

test('discarded and stale appointment drafts cannot send', () => {
  const { s, artist, project, act, ask } = fixture()
  const item = ask('Draft a reminder for tomorrow')
  const payload = {
    id: item.id,
    draft: item.drafts[0].id,
    text: 'Hello',
    approved: true,
  }
  project.appointments[0].status = 'cancelled'
  assert.throws(() => act(artist, 'approve', payload), /changed/)
  act(artist, 'discard', payload)
  assert.throws(() => act(artist, 'approve', payload), /already handled/)
  assert.equal(s.messages.length, 0)
  assert.match(ask('Draft a reminder for tomorrow').answer, /No scheduled/)
})

test('only an artist can grant studio scheduling; project details stay private', () => {
  const { s, artist, other, client, studio, act, project } = fixture()
  const payload = { studio: studio.id, artist: artist.id }
  assert.equal(canManageAppointments(s, studio, artist.id), true)
  assert.equal(canManageAppointments(s, studio, other.id), false)
  assert.equal(canManageAppointments(s, other, other.id), true)
  assert.equal(viewBusiness(s, studio).business.bookings.length, 1)
  assert.doesNotMatch(
    JSON.stringify(viewBusiness(s, studio)),
    /Private detail|Private preparation|ledger|paid|balance/,
  )
  assert.deepEqual(viewProjects(s, studio).projects, [])
  assert.throws(() =>
    actProjects(s, studio, {
      type: 'project.note',
      id: project.id,
      note: 'Hello',
    }),
  )
  const book = {
    type: 'project.book',
    id: project.id,
    start: date(2),
    minutes: 60,
  }
  actProjects(s, studio, book)
  assert.equal(viewBusiness(s, studio).business.bookings.length, 2)
  actProjects(s, studio, {
    type: 'project.cancelAppointment',
    id: project.id,
    appointment: 'booked',
  })
  assert.equal(viewBusiness(s, studio).business.bookings.length, 1)
  act(artist, 'studio.permission', { ...payload, scheduling: false })
  assert.throws(() => act(studio, 'studio.permission', { ...payload, scheduling: true }), /Only the artist/)
  assert.throws(() => actProjects(s, studio, { ...book, start: date(3) }), /unavailable/)
  assert.equal(viewBusiness(s, studio).business.bookings.length, 0)
  assert.equal(viewBusiness(s, client).studios[0].members[0].scheduling, undefined)
  assert.deepEqual(viewBusiness(s, client).studios[0].activity, [])
})

test('public studio registration, owned images, invitation privacy and voluntary membership', () => {
  const { s, artist, client, other, studio, act } = fixture()
  const owner = person('new', 'studio', 'Ink Studio')
  s.users.push(owner)
  registerBusiness(s, owner)
  registerBusiness(s, owner)
  assert.equal(s.studios.length, 2)
  const fields = {
    studio: owner.id,
    name: 'New studio',
    image: '/api/media/photo',
    hours: 'Weekends',
  }
  assert.throws(() => act(studio, 'studio.edit', fields), /Only the owner/)
  assert.throws(() => act(owner, 'studio.edit', fields), /own/)
  s.uploads.push({ owner: owner.id, src: fields.image })
  act(owner, 'studio.edit', fields)
  assert.equal(viewBusiness(s, client).studios[1].image, fields.image)
  const invite = { studio: owner.id, artist: other.id, kind: 'guest' }
  act(owner, 'studio.invite', invite)
  assert.deepEqual(viewBusiness(s, artist).studios[1].invitations, [])
  assert.equal(viewBusiness(s, other).studios[1].invitations.length, 1)
  assert.throws(() => act(artist, 'studio.accept', invite), /unavailable/)
  act(other, 'studio.accept', invite)
  assert.equal(viewBusiness(s, client).studios[1].members[0].kind, 'guest')
  assert.equal(canManageAppointments(s, owner, other.id), false)
  act(other, 'studio.permission', { ...invite, scheduling: true })
  assert.equal(canManageAppointments(s, owner, other.id), true)
  act(other, 'studio.remove', invite)
  assert.equal(canManageAppointments(s, owner, other.id), false)
})

test('client notes, waitlist and timed reminders are private to their artist', () => {
  const { s, artist, client, studio, other, act } = fixture()
  const entry = { client: client.id, text: 'Private follow-up' }
  act(artist, 'note', entry)
  act(artist, 'waitlist', entry)
  assert.throws(() => act(artist, 'waitlist', entry), /already/)
  assert.throws(() => act(studio, 'note', entry), /Only artists/)
  const due = act(artist, 'remind', { ...entry, due: date(-1) })
  act(artist, 'remind', { ...entry, due: date(1) })
  for (const viewer of [client, studio, other]) {
    assert.doesNotMatch(JSON.stringify(viewBusiness(s, viewer)), /Private follow-up/)
    assert.deepEqual(reminderNotifications(s, viewer), [])
  }
  assert.equal(reminderNotifications(s, artist).length, 1)
  markRemindersRead(s, artist)
  assert.equal(reminderNotifications(s, artist)[0].read, true)
  assert.equal(s.reminders[1].read, undefined)
  assert.throws(() => act(other, 'dismiss', due), /no longer available/)
  act(artist, 'dismiss', due)
  assert.deepEqual(reminderNotifications(s, artist), [])
  const report = viewBusiness(s, artist).business
  assert.equal(report.clients[0].note, entry.text)
  act(artist, 'unlist', { id: report.waitlist[0].id })
  assert.deepEqual(viewBusiness(s, artist).business.waitlist, [])
})
