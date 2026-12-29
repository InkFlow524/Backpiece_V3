import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handle, Problem } from '../lib/session.mjs'

const dir = await mkdtemp(join(tmpdir(), 'bp-session-assistant-'))
for (const key of ['DATABASE_URL', 'OPENAI_API_KEY', 'BACKPIECE_ASSISTANT_MODEL']) delete process.env[key]
process.env.BACKPIECE_DB = dir

const close = async () => {
  await (await globalThis.backpieceLocal)?.close()
  delete globalThis.backpieceLocal
}
after(async () => {
  await close()
  await rm(dir, { recursive: true, force: true })
})

function client() {
  const cookies = {}
  const req = {
    headers: new Headers({ 'x-real-ip': crypto.randomUUID() }),
    cookies: { get: (name) => ({ value: cookies[name] }) },
  }
  let state
  async function act(type, fields = {}) {
    const response = await handle(req, { actor: state?.me, type, ...fields })
    Object.assign(cookies, response.cookies)
    state = response.state
    return response.result
  }
  return { act, get state() { return state }, get me() { return state?.me } }
}

const completion = (content) => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })

function mockProvider(t, handler) {
  const old = [process.env.OPENAI_API_KEY, process.env.BACKPIECE_ASSISTANT_MODEL]
  t.mock.method(globalThis, 'fetch', handler)
  process.env.OPENAI_API_KEY = 'mock-credential'
  process.env.BACKPIECE_ASSISTANT_MODEL = 'mock-model'
  t.after(() => {
    for (const [i, key] of ['OPENAI_API_KEY', 'BACKPIECE_ASSISTANT_MODEL'].entries()) {
      if (old[i] === undefined) delete process.env[key]
      else process.env[key] = old[i]
    }
  })
}

async function artistSession() {
  const c = client()
  await c.act('open')
  await c.act('demo', { role: 'artist' })
  return c
}

test('session preflight loads sanitized prior from server history before provider call', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-07T23:00:00Z') })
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
  const c = await artistSession()
  const actor = c.me
  const first = await c.act('assistant.ask', {
    actor,
    question: 'How much did I earn last month? Jess Lee cash@x.org $300 https://x.test',
    timeZone: 'America/Denver',
    reset: true,
  })
  assert.ok(first.id)
  assert.equal(requests.length, 1)
  assert.match(requests[0].messages[1].content, /Prior report=none/)
  assert.doesNotMatch(JSON.stringify(requests[0]), /Jess|Lee|collector3|\$|300|mock-credential|Mountain/i)
  const thread = c.state.business.history[0].thread
  await c.act('assistant.ask', {
    actor,
    question: 'And after expenses?',
    timeZone: 'America/Denver',
    reset: false,
    thread,
  })
  assert.equal(requests.length, 2)
  assert.match(requests[1].messages[1].content, /Prior report=earned period=previousMonth clientFilter=no turn=1/)
  assert.doesNotMatch(JSON.stringify(requests[1]), /Jess|Lee|\$|Mountain|mock-credential/i)
  await c.act('assistant.ask', {
    actor,
    question: 'After expenses overall?',
    timeZone: 'America/Denver',
    reset: true,
  })
  assert.match(requests[2].messages[1].content, /Prior report=none/)
})

test('session blocks non-artists and keeps assistant drafts unsent until approval', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-07T23:00:00Z') })
  const c = await artistSession()
  const collector = client()
  await collector.act('open')
  await collector.act('demo', { role: 'collector' })
  await assert.rejects(
    collector.act('assistant.ask', {
      actor: collector.me,
      question: 'Earnings',
      timeZone: 'America/Denver',
      reset: true,
    }),
    (e) => e instanceof Problem && e.status === 403,
  )
  const sentBefore = c.state.messages.length
  await c.act('assistant.ask', {
    actor: c.me,
    question: 'Draft reminders for tomorrow.',
    timeZone: 'America/Denver',
    reset: true,
  })
  const item = c.state.business.history[0]
  assert.ok(item?.drafts?.length, item?.answer || 'missing drafts in history')
  assert.equal(c.state.messages.length, sentBefore)
  await c.act('business.approve', {
    actor: c.me,
    id: item.id,
    draft: item.drafts[0].id,
    text: item.drafts[0].text,
    approved: true,
  })
  assert.equal(c.state.messages.length, sentBefore + 1)
  assert.match(c.state.messages.at(-1).text, /appointment/i)
})