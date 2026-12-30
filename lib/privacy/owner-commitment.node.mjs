import { createHash, randomBytes } from 'node:crypto'
import { normalizeOwnerEmail, OWNER_WINDOW_SEC, ownerCommitmentMessage } from './owner-commitment.mjs'

export function ownerCommitmentDigest(email, expiry, code) {
  return createHash('sha256').update(ownerCommitmentMessage(email, expiry, code)).digest('hex')
}

export function createOwnerCommitmentSync(email, nowMs = Date.now()) {
  const normalized = normalizeOwnerEmail(email)
  const code = randomBytes(32).toString('hex')
  const expiry = Math.floor(nowMs / 1000) + OWNER_WINDOW_SEC
  const digest = ownerCommitmentDigest(normalized, expiry, code)
  const setting = `${expiry}:${digest}`
  return { email: normalized, code, expiry, digest, setting, envLine: `BACKPIECE_OWNER_INVITE=${setting}` }
}