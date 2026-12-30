/**
 * Operator-issued invites for acceptance scripts against a shared Postgres.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { request } from 'playwright'

export function acceptanceDatabaseUrl() {
  const url = process.env.BACKPIECE_ACCEPTANCE_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim()
  assert.ok(
    url,
    'Set BACKPIECE_ACCEPTANCE_DATABASE_URL (or DATABASE_URL) to the same database the server under test uses.',
  )
  return url
}

export function issueRegistrationInvite(email) {
  const stdout = execFileSync(process.execPath, ['lib/privacy/operator.mjs', 'invite', email], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: acceptanceDatabaseUrl(), BACKPIECE_DB: '' },
  })
  return JSON.parse(stdout.trim()).token
}

// Separate, locally provisioned reviewer; never approve another test's upload.
export async function approvePost(origin, postId) {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
  assert.ok(postId, 'Expected a specific post to review')
  const password = process.env.BACKPIECE_ACCEPTANCE_MODERATOR_PASSWORD
  assert.ok(password, 'Set BACKPIECE_ACCEPTANCE_MODERATOR_PASSWORD for moderator@example.invalid')
  const http = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { 'X-Backpiece': '1', Origin: origin },
  })
  try {
    const login = await http.post('/api', { data: { type: 'login', email: 'moderator@example.invalid', password } })
    assert.equal(login.status(), 200, 'Local moderator sign-in failed')
    const { state } = await login.json()
    assert.equal(state.account.admin, true)
    const review = state.privacy.mediaQueue.find((item) => item.postId === postId)
    assert.ok(review, 'Expected this post to be pending review')
    const response = await http.post('/api', {
      data: { type: 'privacy.reviewMedia', actor: state.me, id: review.id, decision: 'approved' },
    })
    assert.equal(response.status(), 200, 'Media approval failed')
  } finally {
    await http.dispose()
  }
}

export function registrationFields({ handle, name, role, password, invite, location = 'Denver, CO' }) {
  return {
    handle,
    name,
    role,
    email: `${handle}@example.invalid`,
    password,
    adult: 'yes',
    invite,
    location,
  }
}