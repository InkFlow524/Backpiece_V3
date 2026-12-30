// Mobile demo role switches vs web session isolation and credential revocation.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, before, test } from 'node:test'
import { NextRequest } from 'next/server.js'
import { handle } from '../lib/session.mjs'
import { mobileRevoked } from '../lib/mobile-auth.mjs'
import { transaction } from '../lib/db.mjs'
import { issueInvite } from '../lib/privacy/tokens.mjs'
import { hash, random } from '../lib/privacy/tokens.mjs'

const uuid = () => crypto.randomUUID()
const origin = 'http://127.0.0.1'
const endpoint = `${origin}/api`
let POST

before(async () => {
  delete process.env.DATABASE_URL
  delete process.env.CURSOR_APP_ID
  delete process.env.STRIPE_TEST_SECRET_KEY
  process.env.BACKPIECE_DB = `memory://mobile-demo-${uuid()}`
  const hook = registerHooks({
    resolve: (name, ctx, next) => next(name === 'next/server' ? 'next/server.js' : name, ctx),
  })
  try {
    POST = (await import('../app/api/route.js')).POST
  } finally {
    hook.deregister()
  }
  await transaction(sql => sql('select 1'))
})
after(async () => (await globalThis.backpieceLocal)?.close())

async function mobilePost(user, type, fields = {}) {
  const headers = {
    'X-Backpiece': '1',
    'X-Backpiece-Client': 'mobile',
    'Content-Type': 'application/json',
  }
  if (user?.token) headers.Authorization = `Bearer ${user.token}`
  const res = await POST(new NextRequest(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ type, actor: user?.id, ...fields }),
  }))
  const data = await res.json()
  return { status: res.status, data }
}

async function registerMobile(role) {
  const handle = `md_${uuid().slice(0, 8)}`
  const email = `${handle}@example.invalid`
  const password = uuid()
  const invite = await transaction(sql => issueInvite(sql, email))
  const { status, data } = await mobilePost(null, 'register', {
    role, name: handle, handle, email, password, adult: 'yes', invite: invite.token,
  })
  assert.equal(status, 200)
  return { id: data.state.me, token: data.mobileSession, email, password }
}

function webBrowser() {
  const cookies = {}
  const req = {
    headers: new Headers({ 'x-real-ip': uuid() }),
    cookies: { get: (name) => (cookies[name] != null ? { value: cookies[name] } : null) },
  }
  return {
    async act(type, fields = {}) {
      const response = await handle(req, { actor: undefined, ...fields, type })
      Object.assign(cookies, response.cookies)
      return response
    },
    get cookies() { return cookies },
  }
}

test('registered mobile sign-out to demo replaces credential; reopen on stored token is demo only', async () => {
  const user = await registerMobile('artist')
  const registeredId = user.id
  const priorCredential = user.token
  const before = await mobilePost(user, 'open')
  assert.equal(before.data.state.demo, false)
  assert.equal(before.data.state.me, registeredId)

  const signOut = await mobilePost(user, 'demo', { role: 'collector' })
  assert.equal(signOut.status, 200)
  assert.equal(signOut.data.mobileRevoke, undefined)
  assert.ok(signOut.data.mobileSession)
  assert.notEqual(signOut.data.mobileSession, priorCredential)
  assert.equal(signOut.data.state.demo, true)
  assert.equal(signOut.data.state.me, 'collector')
  assert.notEqual(signOut.data.state.me, registeredId)

  const reopened = await mobilePost({ token: signOut.data.mobileSession }, 'open')
  assert.equal(reopened.status, 200)
  assert.equal(reopened.data.state.demo, true)
  assert.equal(reopened.data.state.me, 'collector')
  assert.notEqual(reopened.data.state.me, registeredId)

  const stale = await mobilePost(user, 'open')
  assert.equal(stale.status, 200)
  assert.equal(stale.data.state.demo, true)
  assert.notEqual(stale.data.state.me, registeredId)

  const rowGone = await transaction(async sql => {
    const rows = await sql(
      "select 1 from sessions where network='public' and token_hash=$1",
      [hash(priorCredential)],
    )
    return rows.length === 0
  })
  assert.ok(rowGone)
})

test('registered sign-out retires only the exiting device; sibling session stays registered', async () => {
  const user = await registerMobile('artist')
  const sibling = await mobilePost(null, 'login', { email: user.email, password: user.password })
  assert.equal(sibling.status, 200)
  assert.notEqual(sibling.data.mobileSession, user.token)

  const signOut = await mobilePost(user, 'demo', { role: 'collector' })
  assert.equal(signOut.status, 200)
  assert.equal(signOut.data.state.demo, true)

  const exited = await mobilePost(user, 'open')
  assert.equal(exited.data.state.demo, true)
  assert.notEqual(exited.data.state.me, user.id)

  const other = await mobilePost({ id: user.id, token: sibling.data.mobileSession }, 'open')
  assert.equal(other.status, 200)
  assert.equal(other.data.state.demo, false)
  assert.equal(other.data.state.me, user.id)

  for (const role of ['artist', 'studio']) {
    const swap = await mobilePost({ token: signOut.data.mobileSession }, 'demo', { role })
    assert.equal(swap.status, 200)
    assert.equal(swap.data.state.me, role)
    assert.equal(swap.data.mobileRevoke, undefined)
  }
})

test('web demo role switch still clears an unrelated public web cookie', async () => {
  const member = await registerMobile('collector')
  const web = webBrowser()
  const opened = await web.act('open')
  assert.ok(opened.cookies.bp_demo)
  web.cookies.bp_user = member.token
  const switched = await web.act('demo', { role: 'artist', actor: opened.state.me })
  assert.equal(switched.result.role, 'artist')
  assert.equal(switched.cookies.bp_user, '')
  assert.equal(mobileRevoked(switched.cookies), true)
})

test('bundled demo switch does not emit mobileRevoke; stray bearer does not retain session', async () => {
  const boot = await mobilePost(null, 'open')
  assert.equal(boot.status, 200)
  assert.equal(boot.data.state.me, 'collector')
  const token = boot.data.mobileSession
  const switchArtist = await mobilePost({ id: 'collector', token }, 'demo', { role: 'artist' })
  assert.equal(switchArtist.status, 200)
  assert.equal(switchArtist.data.mobileRevoke, undefined)
  assert.equal(switchArtist.data.mobileSession, undefined)
  const wrong = await mobilePost({ id: 'artist', token: random() }, 'demo', { role: 'artist' })
  assert.equal(wrong.status, 200)
  assert.ok(wrong.data.mobileSession)
  assert.notEqual(wrong.data.mobileSession, token)
  assert.equal(wrong.data.mobileRevoke, undefined)
})

test('account erasure invalidates the erased bearer for the registered account', async () => {
  const handle = `erase_${uuid().slice(0, 8)}`
  const email = `${handle}@example.invalid`
  const password = uuid()
  const invite = await transaction(sql => issueInvite(sql, email))
  const registered = await mobilePost(null, 'register', {
    role: 'artist', name: handle, handle, email, password, adult: 'yes', invite: invite.token,
  })
  assert.equal(registered.status, 200)
  const user = { id: registered.data.state.me, token: registered.data.mobileSession }
  const deleted = await mobilePost(user, 'account.delete', { current: password })
  assert.equal(deleted.status, 200)
  const erased = await mobilePost(user, 'account.erase', { current: password })
  assert.equal(erased.status, 200)
  const after = await mobilePost(user, 'open')
  assert.equal(after.status, 200)
  assert.equal(after.data.state.demo, true)
  assert.notEqual(after.data.state.me, user.id)
})

test('password rotation revokes active bearer; login issues replacement credentials', async () => {
  const user = await registerMobile('studio')
  const before = user.token
  const changed = await mobilePost(user, 'account.password', {
    current: user.password,
    password: `${user.password}-next`,
  })
  assert.equal(changed.status, 200)
  const stale = await mobilePost(user, 'open')
  assert.equal(stale.status, 200)
  assert.equal(stale.data.state.demo, true)
  assert.notEqual(stale.data.state.me, user.id)
  const login = await mobilePost(null, 'login', {
    email: user.email,
    password: `${user.password}-next`,
  })
  assert.equal(login.status, 200)
  assert.ok(login.data.mobileSession)
  assert.notEqual(login.data.mobileSession, before)
})

test('bundled in-place demo switch does not set revoke cookie markers', async () => {
  const boot = await mobilePost(null, 'open')
  const token = boot.data.mobileSession
  const req = {
    cookies: { get: (name) => (name === 'bp_demo' ? { value: token } : null) },
    headers: new Headers({
      'x-backpiece': '1',
      'x-backpiece-client': 'mobile',
      authorization: `Bearer ${token}`,
    }),
  }
  const switched = await handle(req, { type: 'demo', role: 'artist', actor: boot.data.state.me })
  assert.equal(switched.cookies.bp_user, undefined)
  assert.equal(mobileRevoked(switched.cookies), false)
})