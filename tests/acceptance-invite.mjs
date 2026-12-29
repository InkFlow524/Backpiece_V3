/**
 * Operator-issued invites for acceptance scripts against a shared Postgres.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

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