import test from 'node:test'
import assert from 'node:assert/strict'
import { actAssistant, prepareAssistant, sanitizedPrior, viewAssistant } from '../lib/assistant.mjs'
import { actBusiness, seedBusiness, viewBusiness } from '../lib/business.mjs'
import { checkoutSession, postTransaction } from '../lib/finance.mjs'
import { settingsFor } from '../lib/scheduling/rules.mjs'

const artist = { id: 'artist', name: 'Ren Ito', role: 'artist' }
const other = { id: 'other', name: 'Other artist', role: 'artist' }
const client = { id: 'client', name: 'Jess Lee', role: 'collector' }
const second = { id: 'second', name: 'Sam West', role: 'collector' }
const studio = { id: 'studio', name: 'Still Life', role: 'studio' }
const zone = 'America/Denver'
const action = (question, fields) => ({ type: 'assistant.ask', question, timeZone: zone, ...fields })
const booking = (id, start, status = 'scheduled') => ({ id, start, status, minutes: 90 })

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-07T23:00:00Z') })
  const p = {
    id: 'p',
    collector: client.id,
    artist: artist.id,
    title: 'Orchids',
    status: 'active',
    price: 3000,
    deposit: 50,
    rate: 150,
    created: '2025-11-01T12:00:00Z',
    appointments: [
      booking('first', '2026-03-08T16:00:00Z'),
      booking('reserved', '2026-03-08T18:00:00Z', 'pending'),
      booking('cancelled', '2026-03-08T19:00:00Z', 'cancelled'),
      booking('future', '2026-04-08T17:00:00Z'),
    ],
    ledger: [],
    sessions: [],
  }
  const idle = {
    ...p,
    id: 'idle',
    collector: second.id,
    title: 'Peonies',
    deposit: 0,
    appointments: [],
    ledger: [],
    sessions: [],
  }
  const outside = {
    ...idle,
    artist: other.id,
    id: 'outside',
    title: 'Private project',
    sessions: [],
    ledger: [],
  }
  const s = {
    users: [artist, client, second, other, studio],
    projects: [p, idle, outside],
    notifications: [],
    messages: [],
  }
  seedBusiness(s)
  const post = (entry) => postTransaction(p, { author: artist.id, created: '2026-02-02T18:00:00Z', ...entry })
  post({ kind: 'deposit', amountCents: 5000 })
  post({ kind: 'purchase', amountCents: 24000, minutes: 120 })
  // 11:59 p.m. on the final day of the previous Denver month.
  checkoutSession(
    p,
    { id: 's1', minutes: 120, created: '2026-03-01T06:59:00Z' },
    { chargeCents: 30001, paymentCents: 10000, tipCents: 1500 },
  )
  checkoutSession(p, { id: 's2', minutes: 60, created: '2026-03-01T07:00:00Z' }, { used: 60 })
  checkoutSession(outside, { id: 'private', minutes: 360, created: '2026-02-14T19:00:00Z' })
  s.studioAgreements = [
    {
      id: 'a',
      version: 1,
      artist: artist.id,
      studio: studio.id,
      basisPoints: 2500,
      deposits: true,
      prepaid: true,
      effective: '2026-01-01T07:00:00Z',
    },
  ]
  s.studioSettlements = [{ id: 'paid', agreement: 'a', amountCents: 1500, created: '2026-03-01T08:00:00Z' }]
  s.expenses = [
    ['2026-01-04', 'Travel', 1000],
    ['2026-02-03', 'Ink', 2000],
    ['2026-02-15', 'Sanitation', 3000],
    ['2026-03-03', 'Gloves & disposables', 5001],
    ['2026-03-01', 'Ink', 99999, other.id],
  ].map(([date, category, amountCents, owner = artist.id], i) => ({
    id: String(i),
    owner,
    date,
    category,
    amountCents,
    cadence: 'once',
    vendor: 'Art Supply',
  }))
  const run = (a) => {
    const { id } = actAssistant(s, artist, a)
    assert.equal(s.assistantHistory[0].id, id)
    return s.assistantHistory[0]
  }
  const ask = (q, fields = {}) => {
    const continueThread = fields.thread || fields.reset === false
    return run(action(q, { ...(continueThread ? {} : { reset: true }), ...fields }))
  }
  return { s, p, run, ask }
}

test('local reports reconcile cash, earned services, hour bank and period overhead in cents', (t) => {
  const { ask } = fixture(t)
  const earned = ask('How much did I earn last month?')
  assert.equal(earned.mode, 'fallback')
  assert.equal(earned.scope, '2026-02-01 – 2026-02-28 · America/Denver')
  assert.match(earned.answer, /^\$300\.01 earned/)
  assert.equal(earned.details[0][1], '$405.00')
  assert.match(ask('Take-home last month').answer, /^\$190\.01 /)
  assert.match(ask('How much did I spend on tattoo supplies this quarter?').answer, /^\$100\.01 /)
  assert.match(ask('Effective hourly rate last month?').answer, /^\$150\.01 /)
  assert.match(ask('Compare this month with last month').answer, /^\$180\.01 less/)
  assert.match(ask('How much studio commission is due?').answer, /^\$90\.00 /)
  const future = ask('How much revenue is booked for next month?')
  assert.match(future.answer, /^\$225\.00 in estimated/)
  assert.match(future.scope, /2026-04-01 – 2026-04-30/)
  assert.deepEqual(ask('Which clients owe me money?').details, [['Jess Lee', '$150.01']])
  const bank = ask('How much prepaid time do I owe?')
  assert.deepEqual(bank.details, [['Jess Lee', '1h 0m']])
  assert.match(bank.explanation, /^\$120\.00 /)
  assert.match(ask('Prepaid hours?', { client: second.id }).answer, /^0h 0m/)
})

test('flags explain their thresholds; no false outlier claim with insufficient data', (t) => {
  const { s, ask } = fixture(t)
  const flagged = ask('Any unusual expenses?')
  assert.match(flagged.explanation, /\$40\.00/)
  assert.deepEqual(flagged.details, [['2026-03-03 · Art Supply · Gloves & disposables', '$50.01']])
  s.expenses.shift()
  assert.match(ask('Unusual spending').answer, /Not enough history/)
  s.reminders.push({ owner: artist.id, due: '2026-02-03' }, { owner: other.id, due: '2026-02-03' })
  assert.deepEqual(ask('Unfinished admin?').details, [
    ['Pending bookings', 1],
    ['Projects with unpaid work', 1],
    ['Due reminders', 1],
  ])
})

test('calendar reports respect ownership, local DST, pending holds, buffers and blocked time', (t) => {
  const { s, ask } = fixture(t)
  assert.deepEqual(ask('Clients without a next appointment').details, [['Sam West', 'Peonies']])
  assert.equal(ask('Which projects haven’t had a session in 60 days?').details[0][0], 'Peonies · Sam West')
  const tomorrow = ask('Who is booked tomorrow?')
  assert.equal(tomorrow.details.length, 1)
  assert.match(tomorrow.details[0][1], /10:00 AM MDT/)
  assert.equal(ask('Scheduling gaps').details[0][1], '30 min')
  const prefs = settingsFor(s, artist.id)
  prefs.weekly = [{ weekday: 0, kind: 'tattoo', start: '10:00', end: '18:00' }]
  prefs.tattoo.after = 30
  prefs.exceptions = [
    { from: '2026-03-08', to: '2026-03-08', type: 'blocked', kind: 'both', start: '14:00', end: '15:00' },
  ]
  s.scheduling = { artist: prefs }
  assert.match(ask('Scheduling gaps tomorrow').details[0][0], /3:00 PM MDT/)
  assert.doesNotMatch(JSON.stringify(s.assistantHistory), /Private project/)
})

test('assistant produces private pending reminders only; existing approval checks remain authoritative', (t) => {
  const { s, ask, p } = fixture(t)
  const item = ask('Draft reminders for tomorrow.', { approved: true, text: 'Do not send' })
  assert.equal(item.drafts.length, 1)
  assert.equal(s.messages.length, 0)
  assert.equal(s.notifications.length, 0)
  const approve = {
    type: 'business.approve',
    id: item.id,
    draft: item.drafts[0].id,
    text: 'Reviewed message.',
  }
  assert.throws(() => actBusiness(s, artist, approve), /Approve/)
  approve.approved = true
  assert.throws(() => actBusiness(s, other, approve), /unavailable/)
  s.blocks = [{ owner: client.id, user: artist.id }]
  assert.throws(() => actBusiness(s, artist, approve), /unavailable/)
  assert.equal(ask('Draft reminders for tomorrow').drafts.length, 0)
  s.blocks = []
  actBusiness(s, artist, approve)
  assert.equal(s.messages[0].text, 'Reviewed message.')
  assert.equal(s.messages[0].to, client.id)
  assert.throws(() => actBusiness(s, artist, approve), /handled/)
  const next = ask('Draft a reminder for my next appointment.')
  p.appointments[0].status = 'cancelled'
  assert.throws(
    () => actBusiness(s, artist, { ...approve, id: next.id, draft: next.drafts[0].id }),
    /changed/,
  )
  assert.equal(s.messages.length, 1)
  assert.deepEqual(viewBusiness(s, other).business.history, [])
})

test('reject unauthorized roles, foreign clients, malformed input and user-supplied intents', (t) => {
  const { s, ask } = fixture(t)
  for (const actor of [client, studio]) {
    assert.deepEqual(viewAssistant(s, actor), {})
    assert.throws(() => actAssistant(s, actor, action('Earnings')), /artists/)
  }
  assert.throws(() => ask('Earnings', { client: other.id }), /Choose a client/)
  assert.throws(() => ask('Earnings', { timeZone: 'bad' }), /time zone/)
  assert.throws(() => ask('x'.repeat(401)), /400/)
  assert.equal(
    ask('Generate a tattoo design', { plan: { report: 'draft' }, mode: 'model' }).report,
    'unknown',
  )
  assert.equal(ask('Cancel all appointments').report, 'unknown')
  assert.equal(s.notifications.length, 0)
})

function mockProvider(t, fetch) {
  const old = [process.env.OPENAI_API_KEY, process.env.BACKPIECE_ASSISTANT_MODEL]
  t.mock.method(globalThis, 'fetch', fetch)
  process.env.OPENAI_API_KEY = 'mock-credential'
  process.env.BACKPIECE_ASSISTANT_MODEL = 'mock-model'
  t.after(() => {
    for (const [i, key] of ['OPENAI_API_KEY', 'BACKPIECE_ASSISTANT_MODEL'].entries()) {
      if (old[i] === undefined) delete process.env[key]
      else process.env[key] = old[i]
    }
  })
}

const completion = (content) => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })

test('mocked model HTTP receives only vocabulary; its validated choice routes a live, local report', async (t) => {
  const { s, run } = fixture(t)
  const requests = []
  mockProvider(t, async (url, init) => {
    requests.push({ url, init })
    return completion('{"report":"takeHome"}')
  })
  assert.deepEqual(viewAssistant(s, artist), { assistant: { configured: true } })
  const a = action(
    'What did I keep last month? Jess Lee, cash@example.org $405.00 https://example.org/earn',
    {
      actor: artist.id,
      client: client.id,
      url: 'https://example.org',
      report: 'draft',
    },
  )
  await prepareAssistant(a)
  assert.equal(requests.length, 1)
  const [{ url, init }] = requests
  assert.equal(url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(init.redirect, 'error')
  const body = JSON.parse(init.body)
  assert.equal(body.model, 'mock-model')
  assert.equal(body.store, false)
  assert.equal(body.response_format.json_schema.strict, true)
  assert.match(body.messages[1].content, /Prior report=none/)
  assert.match(body.messages[1].content, /Keywords: what did i keep last month/)
  assert.doesNotMatch(init.body, /Orchids|Jess|Lee|example|405|mock-credential|Art Supply/i)
  const result = run(a)
  assert.equal(result.mode, 'model')
  assert.match(result.answer, /^\$190\.01 /)
  assert.equal(result.drafts, undefined)
  assert.equal(s.messages.length, 0)
  assert.doesNotMatch(JSON.stringify(result), /mock-credential/)
  assert.equal(run(a).mode, 'fallback')
})

test('multi-turn threads inherit periods, reset breaks context and stale turns expire', (t) => {
  const { ask, s } = fixture(t)
  const first = ask('How much did I earn last month?')
  assert.equal(first.periodKey, 'previousMonth')
  assert.equal(first.turn, 1)
  assert.ok(first.thread)
  const second = ask('After expenses?', { reset: false })
  assert.equal(second.mode, 'context')
  assert.equal(second.turn, 2)
  assert.equal(second.continued, true)
  assert.equal(second.thread, first.thread)
  assert.match(second.answer, /^\$190\.01 /)
  const third = ask('How much did I spend on supplies this quarter?')
  assert.match(third.answer, /^\$100\.01 /)
  ask('How much did I earn last month?', { reset: false })
  t.mock.timers.tick(3 * 60 * 60 * 1000)
  const afterStale = ask('After expenses?', { reset: false })
  assert.equal(afterStale.continued, false)
  assert.match(afterStale.explanation || '', /too old/)
})

test('client-scoped follow-ups keep prepaid and booking context', (t) => {
  const { ask } = fixture(t)
  ask('How much prepaid time do I owe?', { client: client.id })
  const booking = ask('Their next booking?', { reset: false })
  assert.equal(booking.report, 'bookings')
  assert.equal(booking.clientScope, 'selected')
  assert.match(booking.details[0][0], /Jess Lee/)
})

test('absent config, HTTP failures and malformed plans all fail closed to local rules', async (t) => {
  const { run, s } = fixture(t)
  let calls = 0
  const replies = [
    () => completion('{"report":"draft"}'),
    () => completion('{"report":"earned","answer":"$90 trillion","action":"business.approve"}'),
    () => completion('this is not JSON'),
    () => new Response('', { status: 429 }),
    () => {
      throw Error('timeout')
    },
  ]
  mockProvider(t, async () => replies[calls++]())
  for (const _ of replies) {
    const a = action('How much did I earn last month?')
    await prepareAssistant(a)
    const result = run(a)
    assert.equal(result.mode, 'fallback')
    assert.match(result.answer, /^\$300\.01 earned/)
    assert.equal(result.drafts, undefined)
  }
  await prepareAssistant(action('Draft reminders for tomorrow'))
  await prepareAssistant(action('Draw a tattoo'))
  delete process.env.BACKPIECE_ASSISTANT_MODEL
  assert.deepEqual(viewAssistant(s, artist), { assistant: { configured: false } })
  await prepareAssistant(action('How much did I earn last month?'))
  assert.equal(calls, replies.length + 1)
  assert.equal(s.messages.length, 0)
})

test('natural follow-ups across router keep deterministic cents and safe model context', async (t) => {
  const { s, run, ask } = fixture(t)
  const requests = []
  mockProvider(t, async (_url, init) => {
    const body = JSON.parse(init.body)
    requests.push(body)
    const line = body.messages[1].content
    if (/expenses/.test(line))
      return completion(
        '{"report":"takeHome","period":"","inherit":true,"compare":false,"clientScope":"inherit","clarify":""}',
      )
    return completion(
      '{"report":"earned","period":"previousMonth","inherit":false,"compare":false,"clientScope":"","clarify":""}',
    )
  })
  const earnedAction = action('How much did I earn last month?', { reset: true })
  await prepareAssistant(earnedAction)
  const first = run(earnedAction)
  assert.equal(first.mode, 'model')
  assert.match(first.answer, /^\$300\.01 earned/)
  assert.match(requests[0].messages[1].content, /Prior report=none/)
  assert.doesNotMatch(requests[0].messages[1].content, /Jess|\$|300|Orchids|ledger/i)

  const afterAction = action('And after expenses?', { reset: false, thread: first.thread })
  await prepareAssistant(afterAction, sanitizedPrior(s, artist, afterAction))
  assert.equal(requests.length, 2)
  assert.match(requests[1].messages[1].content, /Prior report=earned period=previousMonth clientFilter=no turn=1/)
  assert.doesNotMatch(requests[1].messages[1].content, /Jess|\$|190|300/i)
  const second = run(afterAction)
  assert.equal(second.mode, 'model')
  assert.match(second.answer, /^\$190\.01 /)

  const quarter = ask('How about this quarter?', { reset: false })
  assert.equal(quarter.mode, 'context')
  assert.equal(quarter.periodKey, 'currentQuarter')
  assert.match(quarter.answer, /^\$220\.00 /)
  assert.equal(requests.length, 2)
})

test('clarification reset role isolation and draft approval stay authoritative', async (t) => {
  const { s, run, ask } = fixture(t)
  mockProvider(t, async () =>
    completion(
      '{"report":"prepaid","period":"","inherit":false,"compare":false,"clientScope":"","clarify":"chooseClient"}',
    ),
  )
  const needsClient = action('Prepaid hours for this client?', { reset: true })
  await prepareAssistant(needsClient)
  const clarify = run(needsClient)
  assert.match(clarify.answer, /Choose a client/)
  assert.equal(s.messages.length, 0)

  ask('How much did I earn last month?')
  const fresh = ask('And after expenses?', { reset: true })
  assert.equal(fresh.turn, 1)
  assert.equal(fresh.mode, 'fallback')

  assert.throws(() => actAssistant(s, client, action('Earnings', { reset: true })), /artists/)
  assert.deepEqual(viewBusiness(s, other).business.history, [])

  const item = ask('Draft reminders for tomorrow.')
  const approve = {
    type: 'business.approve',
    id: item.id,
    draft: item.drafts[0].id,
    text: 'See you soon.',
    approved: true,
  }
  actBusiness(s, artist, approve)
  assert.equal(s.messages.length, 1)
  assert.throws(() => actBusiness(s, artist, approve), /handled/)
})

test('mocked model receives sanitized prior metadata without client data', async (t) => {
  const { s, run, ask } = fixture(t)
  const first = ask('How much did I earn last month?')
  const requests = []
  mockProvider(t, async (url, init) => {
    requests.push(JSON.parse(init.body))
    return completion('{"report":"takeHome","period":"","inherit":true,"compare":false,"clientScope":"inherit"}')
  })
  const a = action('What did I keep?', { thread: first.thread })
  await prepareAssistant(a, sanitizedPrior(s, artist, a))
  assert.equal(requests.length, 1)
  assert.match(requests[0].messages[1].content, /Prior report=earned period=previousMonth/)
  assert.doesNotMatch(requests[0].messages[1].content, /Jess|300|Orchids/i)
  const result = run(a)
  assert.equal(result.mode, 'model')
  assert.match(result.answer, /^\$190\.01 /)
})
