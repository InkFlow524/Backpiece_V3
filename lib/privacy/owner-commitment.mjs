export const OWNER_WINDOW_SEC = 72 * 3600

export function normalizeOwnerEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[^@\s<>,;:]+@[^@\s<>,;:]+\.[^@\s<>,;:]+$/.test(email) || email.length > 254)
    throw Error('Enter a valid email address.')
  return email
}

export function ownerCommitmentMessage(email, expiry, code) {
  return `owner:v1:${email}:${expiry}:${String(code).trim()}`
}

async function sha256Hex(message) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Browser-safe generator; runs locally only — no server contact. */
export async function createOwnerCommitment(email, nowMs = Date.now()) {
  const normalized = normalizeOwnerEmail(email)
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const code = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  const expiry = Math.floor(nowMs / 1000) + OWNER_WINDOW_SEC
  const digest = await sha256Hex(ownerCommitmentMessage(normalized, expiry, code))
  const setting = `${expiry}:${digest}`
  return { email: normalized, code, expiry, digest, setting, envLine: `BACKPIECE_OWNER_INVITE=${setting}` }
}