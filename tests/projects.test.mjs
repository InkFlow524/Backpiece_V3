import test from 'node:test'
import assert from 'node:assert/strict'
import { actProjects, seedProjects, viewProjects } from '../lib/projects.mjs'
import { seedBusiness, viewBusiness } from '../lib/business.mjs'
import { seedSocial } from '../lib/seed.mjs'
import { mediaVisible, view } from '../lib/network.mjs'

const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
const testPay = { checkout: 'test' }
const request = {
  title: 'Thistle',
  placement: 'Forearm',
  description: 'Single stem.',
  budget: 900,
  style: 'Botanical',
  size: '5 inches',
  availability: 'Tuesday',
}
const quote = { estimated: 4, price: 800, deposit: 100 }

function fixture() {
  const s = seedSocial({ portrait: [], work: [], studio: [], flash: [] })
  seedProjects(s)
  seedBusiness(s)
  const user = (id) => s.users.find((u) => u.id === id)
  const post = (id) => s.posts.find((p) => p.id === id)
  const get = (id) => s.projects.find((p) => p.id === id)
  const act = (actor, type, fields = {}) => actProjects(s, user(actor), { ...fields, type: `project.${type}` })
  const claim = (actor = 'collector', id = 'flash1', fields = {}) =>
    act(actor, 'claim', { ...testPay, post: id, price: post(id).price, amount: post(id).deposit, ...fields })
  const projects = (actor) => viewProjects(s, user(actor)).projects
  const upload = (actor) => {
    const id = crypto.randomUUID()
    const src = `/api/media/${id}`
    s.uploads.push({ id, owner: actor, src })
    return src
  }
  const unchanged = (run, reason) => {
    const before = structuredClone(s)
    assert.throws(run, reason)
    assert.deepEqual(s, before)
  }
  return { s, user, post, get, act, claim, projects, upload, unchanged }
}

test('seeded Undertow sequence, time and payment ledger reconcile', () => {
  const { get, projects } = fixture()
  const p = get('sleeve')
  assert.equal(p.title, 'Undertow')
  assert.deepEqual(
    [p.materials[0].image, ...p.sessions.map((i) => i.image), p.image],
    ['undertow-stencil', 'undertow-lines', 'undertow-session', 'undertow'].map((n) => `/art/${n}.webp`),
  )
  assert.equal(p.balance, 180)
  assert.equal(
    p.balance,
    p.ledger.reduce((n, e) => n + e.minutes, 0),
  )
  assert.equal(
    p.paid,
    p.ledger.reduce((n, e) => n + e.amount, 0),
  )
  assert.equal(p.appointments.filter((a) => a.status === 'scheduled').length, 1)
  assert.equal(projects('collector').length, 2)
  assert.equal(projects('artist').length, 3)
  assert.equal(projects('studio').length, 0)
})

test('exclusive flash: one claim creates one active project, test deposit and private conversation', () => {
  const { claim, get, s, post, projects, unchanged } = fixture()
  const { id } = claim()
  const p = get(id)
  assert.equal(p.collector, 'collector')
  assert.equal(p.artist, post('flash1').author)
  assert.equal(p.status, 'active')
  assert.equal(p.post, 'flash1')
  assert.equal(p.price, post('flash1').price)
  assert.equal(p.paid, post('flash1').deposit)
  assert.deepEqual(
    p.ledger.map((e) => e.kind),
    ['deposit'],
  )
  assert.equal(post('flash1').claimCount, 1)
  assert.equal(post('flash1').claimedBy, 'collector')
  assert.equal(s.messages.at(-1).project, id)
  assert.equal(
    projects('collector2').some((item) => item.id === id),
    false,
  )
  // These are sequential under the network row lock, including requests
  // originally sent against the same visible inventory.
  unchanged(() => claim('collector2'), /sold out/)
  unchanged(() => claim(), /sold out/)
})

test('failed or stale checkout never consumes stock or creates a project', () => {
  const { claim, unchanged } = fixture()
  for (const fields of [{ checkout: '' }, { amount: 0 }, { price: 1 }, { placement: ' ' }]) {
    unchanged(() => claim('collector', 'flash1', fields), /checkout|amount|price|placement/i)
  }
  unchanged(() => claim('artist'), /account/)
  unchanged(() => claim('studio'), /account/)
  unchanged(() => claim('collector', 'work1'), /unavailable/)
  assert.ok(claim().id)
})

test('private and follower-only inventory respects audience boundaries', () => {
  const { claim, post, user, unchanged } = fixture()
  post('flash1').privacy = 'private'
  unchanged(() => claim(), /unavailable/)
  post('flash1').privacy = 'followers'
  user('artist').followers = ['collector2']
  unchanged(() => claim(), /unavailable/)
  assert.ok(claim('collector2').id)
})

test('limited and repeatable designs retain purchases even after cancellation', () => {
  const { act, claim, post, unchanged } = fixture()
  post('flash3').limit = 2
  const first = claim('collector', 'flash3')
  unchanged(() => claim('collector', 'flash3'), /already/)
  claim('collector2', 'flash3')
  assert.equal(post('flash3').claimCount, 2)
  assert.equal(post('flash3').claimedBy, undefined)
  act('collector', 'cancel', first)
  unchanged(() => claim('collector', 'flash3'), /sold out/)
  for (let i = 0; i < 4; i++) act('collector', 'cancel', claim('collector', 'flash4'))
  assert.equal(post('flash4').claimCount, 4)
  const exclusive = claim()
  act('artist', 'cancel', exclusive)
  unchanged(() => claim('collector2'), /sold out/)
})

test('full flash journey: appointment, completion photo, final payment, aftercare and healed image', () => {
  const { act, claim, get, upload, unchanged, projects } = fixture()
  const { id } = claim()
  const p = get(id)
  act('collector', 'book', { id, start: later(1440), minutes: 150 })
  const appointment = p.appointments[0].id
  const session = { id, appointment, minutes: 130, image: upload('artist'), note: 'Done' }
  unchanged(() => act('collector', 'session', session), /artist/)
  unchanged(() => act('artist', 'complete', { id }), /session/)
  act('artist', 'session', session)
  assert.equal(p.appointments[0].status, 'completed')
  assert.equal(p.sessions[0].minutes, 130)
  const progress = projects('artist')
    .find((project) => project.id === id)
    .materials.find((m) => m.id === p.sessions[0].id)
  assert.equal(progress.kind, 'progress')
  assert.equal(progress.image, session.image)
  assert.equal(progress.author, 'artist')
  unchanged(() => act('artist', 'session', session), /scheduled/)
  act('artist', 'complete', { id, image: upload('artist') })
  assert.equal(p.status, 'completed')
  assert.equal(p.materials[0].kind, 'work')
  unchanged(() => act('artist', 'book', { id, minutes: 60, start: later(1440) }), /not active/)
  const pay = { ...testPay, id, purpose: 'balance', amount: p.price - p.paid }
  act('collector', 'pay', pay)
  assert.equal(p.paid, p.price)
  unchanged(() => act('collector', 'pay', pay), /Nothing/)
  act('artist', 'aftercare', { id, note: 'Follow up next week.' })
  act('collector', 'material', { id, image: upload('collector'), kind: 'healed' })
  assert.equal(p.materials[1].kind, 'healed')
  assert.equal(p.aftercare.length, 1)
})

test('consult intake validates artist and image, then requires a quote and matching deposit before booking', () => {
  const { act, get, upload, unchanged, user } = fixture()
  const intake = { ...request, artist: 'artist', image: upload('collector') }
  user('artist').open = false
  unchanged(() => act('collector', 'consult', intake), /closed/)
  user('artist').open = true
  unchanged(() => act('collector', 'consult', { ...intake, image: '/guess.jpg' }), /upload/)
  unchanged(() => act('collector', 'consult', { ...intake, description: '' }), /concept/)
  const { id } = act('collector', 'consult', intake)
  const p = get(id)
  assert.equal(p.status, 'requested')
  assert.equal(p.materials[0].kind, 'reference')
  assert.equal(p.availability, 'Tuesday')
  unchanged(() => act('collector', 'accept', { id, ...quote }), /artist/)
  unchanged(() => act('artist', 'accept', { id, ...quote, deposit: 801 }), /deposit/)
  act('artist', 'accept', { id, ...quote, deposit: 400 })
  assert.equal(p.status, 'accepted')
  const book = { id, minutes: 80, start: later(1440) }
  unchanged(() => act('collector', 'book', book), /not active/)
  const pay = { id, ...testPay, amount: 400, purpose: 'deposit' }
  unchanged(() => act('artist', 'pay', pay), /collector/)
  unchanged(() => act('collector', 'pay', { ...pay, amount: 399 }), /amount/)
  act('collector', 'pay', pay)
  assert.equal(p.paid, 400)
  // A stale deposit request cannot also pay an equal-sized balance.
  unchanged(() => act('collector', 'pay', pay), /payment/)
  act('collector', 'book', book)
  assert.equal(p.appointments.length, 1)
})

test('artist can create a client project without deposit and decline a separate consultation', () => {
  const { act, get, unchanged } = fixture()
  const setup = { ...request, ...quote, collector: 'collector2', deposit: 0 }
  unchanged(() => act('collector', 'create', setup), /account/)
  unchanged(() => act('artist', 'create', { ...setup, collector: 'studio' }), /collector/)
  const { id } = act('artist', 'create', setup)
  assert.equal(get(id).status, 'active')
  assert.equal(get(id).collector, 'collector2')
  act('artist', 'decline', { id: 'moth', note: 'Outside my style.' })
  assert.equal(get('moth').status, 'declined')
  unchanged(() => act('artist', 'accept', { id: 'moth', ...quote }), /closed/)
})

test('appointments reject past times, invalid durations and overlap across either participant', () => {
  const { claim, act, get, unchanged } = fixture()
  const first = claim()
  const sameClient = claim('collector', 'flash2')
  const sameArtist = act('artist', 'create', { ...request, ...quote, deposit: 0, collector: 'collector2' })
  const slot = { start: later(1440), minutes: 120 }
  for (const invalid of [{ minutes: 0 }, { minutes: 750 }, { start: later(-10) }, { start: 'tomorrow' }]) {
    unchanged(() => act('artist', 'book', { ...first, ...slot, ...invalid }), /minutes|future/)
  }
  act('artist', 'book', { ...first, ...slot })
  for (const project of [sameClient, sameArtist]) {
    unchanged(
      () =>
        act('collector' === get(project.id).collector ? 'collector' : 'artist', 'book', { ...project, ...slot }),
      /overlaps/,
    )
  }
  const adjacent = new Date(Date.parse(slot.start) + 120 * 60000).toISOString()
  act('collector', 'book', { ...sameClient, ...slot, start: adjacent })
  assert.equal(get(sameClient.id).appointments.length, 1)
})

test('rescheduling preserves old appointments, cancellation releases calendar space, completion closes scheduling', () => {
  const { claim, act, get, unchanged } = fixture()
  const { id } = claim()
  const p = get(id)
  const slot = { id, start: later(1440), minutes: 120 }
  act('collector', 'book', slot)
  const old = p.appointments[0]
  unchanged(() => act('artist', 'book', { ...slot, start: 'no', appointment: old.id }), /future/)
  act('artist', 'book', { ...slot, appointment: old.id, start: later(1470) })
  assert.equal(old.status, 'cancelled')
  assert.equal(old.replacement, p.appointments[1].id)
  unchanged(() => act('artist', 'cancelAppointment', { id, appointment: old.id }), /scheduled/)
  act('collector', 'cancelAppointment', { id, appointment: old.replacement, note: 'Travel' })
  act('artist', 'book', slot)
  act('artist', 'session', { id, minutes: 45 })
  unchanged(() => act('artist', 'complete', { id }), /scheduled/)
  act('collector', 'cancel', { id })
  assert.ok(p.appointments.every((a) => a.status === 'cancelled'))
})

test('a studio grant permits only scheduling, and is checked again at mutation time', () => {
  const { s, act, claim, get, projects, unchanged } = fixture()
  const { id } = claim()
  const book = { id, start: later(2880), minutes: 60 }
  unchanged(() => act('studio2', 'book', book), /unavailable/)
  act('studio', 'book', book)
  assert.deepEqual(projects('studio'), [])
  assert.equal(get(id).timeline.at(-1).author, 'studio')
  assert.deepEqual(
    s.notifications
      .slice(0, 2)
      .map((n) => n.to)
      .sort(),
    ['artist', 'collector'],
  )
  unchanged(() => act('studio', 'session', book), /unavailable/)
  unchanged(() => act('studio', 'note', { id, note: 'Private' }), /unavailable/)
  const appointment = get(id).appointments[0].id
  s.studios.find((st) => st.id === 'studio').members.find((m) => m.artist === 'artist').scheduling = false
  unchanged(() => act('studio', 'cancelAppointment', { id, appointment }), /unavailable/)
})

test('artist drafts and notes never leak through client projections, notifications, or media access', () => {
  const { s, act, user, projects, upload, unchanged } = fixture()
  const id = 'sleeve'
  const image = upload('artist')
  const privateNote = 'Private note for stencil revision'
  const draft = { id, image, kind: 'revision', private: true, note: 'Draft caption' }
  const before = structuredClone(view(s, user('collector')))
  act('artist', 'note', { id, note: privateNote })
  act('artist', 'material', draft)
  assert.deepEqual(view(s, user('collector')), before)
  assert.ok(mediaVisible(view(s, user('artist')), image))
  for (const actor of ['collector', 'collector2', 'artist2', 'studio']) {
    const projection = view(s, user(actor))
    assert.equal(mediaVisible(projection, image), false)
    assert.equal(JSON.stringify(projection).includes(privateNote), false)
  }
  const material = projects('artist')
    .find((p) => p.id === id)
    .materials.at(-1).id
  unchanged(() => act('collector', 'shareDraft', { id, material }), /artist/)
  act('artist', 'shareDraft', { id, material })
  assert.ok(mediaVisible(view(s, user('collector')), image))
  assert.equal(mediaVisible(view(s, user('collector2')), image), false)
  assert.equal(
    s.posts.some((p) => p.image === image),
    false,
  )
  assert.equal('notes' in projects('collector').find((p) => p.id === id), false)
})

test('project actions ignore caller-specified recipients, enforce role and require owned uploads', () => {
  const { s, act, upload, unchanged } = fixture()
  const id = 'sleeve'
  const image = upload('collector2')
  for (const type of ['session', 'complete', 'offer', 'note', 'adjust', 'correct', 'aftercare']) {
    unchanged(() => act('collector', type, { id }), /artist/)
  }
  for (const type of ['message', 'material', 'session', 'cancel', 'book']) {
    unchanged(() => act('collector2', type, { id }), /unavailable/)
  }
  unchanged(() => act('artist', 'material', { id, kind: 'revision', image }), /upload/)
  unchanged(() => act('artist', 'message', { id, note: 'Test', image }), /upload/)
  unchanged(() => act('collector', 'material', { id, image, kind: 'work' }), /type/)
  act('collector', 'message', { id, to: 'studio', note: 'Is this okay?', image: upload('collector') })
  assert.equal(s.messages.at(-1).to, 'artist')
  assert.equal(s.messages.at(-1).project, id)
})

test('Hour Bank: one-time offer, regular purchase, artist-recorded payment, partial draw and corrections reconcile', () => {
  const { s, act, get, claim, user, unchanged } = fixture()
  const { id } = claim()
  const p = get(id)
  act('artist', 'offer', { id, amount: 160, minutes: 60 })
  const offer = p.offers[0].id
  const buy = { id, offer, ...testPay, amount: 160, minutes: 600 }
  unchanged(() => act('collector', 'purchase', { ...buy, amount: 1 }), /amount/)
  act('collector', 'purchase', buy)
  assert.equal(p.balance, 60)
  unchanged(() => act('collector', 'purchase', buy), /unavailable/)
  act('collector', 'purchase', { id, ...testPay, amount: p.rate, minutes: 60 })
  act('artist', 'purchase', { id, amount: 60, minutes: 30, note: 'In studio' })
  const original = p.ledger.at(-1)
  assert.equal(p.balance, 150)
  act('artist', 'session', { id, minutes: 105, used: 90, note: 'Linework' })
  assert.equal(p.balance, 60)
  assert.equal(p.ledger.at(-1).session, p.sessions[0].id)
  act('artist', 'adjust', { id, minutes: 15, note: 'Setup time credited' })
  const correction = { id, entry: original.id, note: 'Entered twice' }
  act('artist', 'correct', correction)
  assert.equal(p.balance, 45)
  assert.equal(original.minutes, 30)
  assert.equal(p.ledger.at(-1).reverses, original.id)
  assert.equal(p.ledger.at(-1).amount, -60)
  assert.equal(p.paid, p.deposit + 160 + p.rate)
  unchanged(() => act('artist', 'correct', correction), /reversed/)
  unchanged(() => act('artist', 'correct', { ...correction, entry: p.ledger[0].id }), /reversed/)
  assert.equal(
    p.balance,
    p.ledger.reduce((n, e) => n + e.minutes, 0),
  )
  assert.equal(
    p.paid,
    p.ledger.reduce((n, e) => n + e.amount, 0),
  )
  const report = viewBusiness(s, user('artist')).business.clients.find((c) => c.id === p.collector)
  assert.equal(report.prepaid, get('sleeve').balance + p.balance)
})

test('session and Hour Bank validation cannot partially consume time or close an unfinished project', () => {
  const { get, act, unchanged } = fixture()
  const id = 'sleeve'
  const p = get(id)
  const appointment = p.appointments.at(-1).id
  for (const bad of [
    { minutes: -1 },
    { minutes: '30' },
    { used: 200 },
    { used: -5 },
    { used: 90.5 },
    { image: '/art/bad.webp' },
  ]) {
    unchanged(() => act('artist', 'session', { id, appointment, minutes: 240, ...bad }), /minutes|bank|upload/i)
  }
  unchanged(() => act('artist', 'session', { id, minutes: 10, used: 15 }), /minutes/)
  unchanged(() => act('artist', 'adjust', { id, minutes: 10 }), /note/)
  unchanged(() => act('artist', 'adjust', { id, minutes: -181, note: 'Too much' }), /Hour Bank/)
  unchanged(() => act('artist', 'correct', { id, entry: p.ledger[1].id, note: 'Consumed' }), /Hour Bank/)
  unchanged(() => act('collector', 'purchase', { id, minutes: 60, amount: 1, ...testPay }), /amount/)
  unchanged(() => act('collector', 'cancel', { id }), /Hour Bank/)
  act('artist', 'session', { id, appointment, minutes: 180, used: 180 })
  assert.equal(p.balance, 0)
  act('artist', 'correct', { id, entry: p.ledger.at(-1).id, note: 'Should have billed at the studio' })
  assert.equal(p.balance, 180)
  unchanged(() => act('artist', 'complete', { id }), /Hour Bank/)
  act('artist', 'session', { id, minutes: 240, used: 180 })
  act('artist', 'complete', { id })
  assert.equal(p.status, 'completed')
  unchanged(() => act('artist', 'adjust', { id, note: 'Closed', minutes: 15 }), /active/)
})
