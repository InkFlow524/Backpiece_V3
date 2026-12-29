import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { ownerCommitmentMessage } from './owner-commitment.mjs'
import { revokeAppleSessions } from '../notifications/devices.mjs'

const derive = promisify(scrypt)
export const hash = (input) => createHash('sha256').update(input).digest('hex')
export const random = () => randomBytes(32).toString('hex')
export const invalidCode = 'This code is invalid or expired. Check the address or request a new code.'

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[^@\s<>,;:]+@[^@\s<>,;:]+\.[^@\s<>,;:]+$/.test(email) || email.length > 254)
    throw Error('Enter a valid email address.')
  return email
}

// Preserve the exact V2 scrypt format and cost parameters.
export async function passwordHash(password, salt = random()) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 128)
    throw Error('Use 10–128 characters for your password.')
  const key = await derive(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  return `${salt}:${key.toString('hex')}`
}

export async function checkPassword(password, stored) {
  const [salt, expected] = (stored || `${random()}:${random()}`).split(':')
  const actual = await passwordHash(password, salt)
  if (!timingSafeEqual(Buffer.from(actual), Buffer.from(`${salt}:${expected}`)) || !stored)
    throw Error('Check your email and password.')
}

const validity = { invite: '72 hours', verification: '30 minutes', recovery: '30 minutes', backup: '365 days' }
async function issue(sql, kind, email, id = null) {
  const token = random()
  await sql('delete from account_tokens where expires<=now()')
  const [{ expires }] = await sql(
    `insert into account_tokens(token_hash,kind,email,account_id,expires)
     values ($1,$2,$3,$4,now()+$5::interval)
     on conflict (email,kind) do update set token_hash=excluded.token_hash, created=now(),
       account_id=excluded.account_id, expires=excluded.expires returning expires`,
    [hash(token), kind, email, id, validity[kind]],
  )
  return { token, expires }
}

export async function issueInvite(sql, address) {
  const email = normalizeEmail(address)
  if ((await sql('select 1 from accounts where email=$1', [email])).length)
    throw Error('Invites are for new accounts only.')
  return issue(sql, 'invite', email)
}

// Operator and delivery adapter only. Never return mailbox codes to the browser.
export async function mailboxCode(sql, kind, address) {
  const email = normalizeEmail(address)
  const [account] = await sql('select id,email_verified_at from accounts where email=$1 for update', [email])
  if (!account || (kind === 'recovery' ? !account.email_verified_at : kind !== 'verification' || account.email_verified_at))
    return null
  return issue(sql, kind, email, account.id)
}

export async function consume(sql, code, kind, email, id = null) {
  const value = typeof code === 'string' ? code.trim() : ''
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error(invalidCode)
  const rows = await sql(
    `delete from account_tokens where token_hash=$1 and email=$2 and expires>now()
       and (kind=$3 or ($3='recovery' and kind='backup'))
       and account_id is not distinct from $4::uuid returning kind`,
    [hash(value), email, kind, id],
  )
  if (!rows.length) throw Error(invalidCode)
}

export async function replacePassword(sql, id, digest) {
  const retiring = (await sql("select token_hash from sessions where network='public' and actor=$1", [id]))
    .map(row => row.token_hash)
  await sql('update accounts set password_hash=$1 where id=$2', [digest, id])
  await sql('delete from account_tokens where account_id=$1', [id])
  await revokeAppleSessions(sql, retiring)
  await sql("delete from sessions where network='public' and actor=$1", [id])
}

export async function redeemRecovery(sql, address, code, digest) {
  const email = normalizeEmail(address)
  const [account] = await sql('select id from accounts where email=$1 for update', [email])
  if (!account) throw Error(invalidCode)
  await consume(sql, code, 'recovery', email, account.id)
  await replacePassword(sql, account.id, digest)
}

export async function issueBackup(sql, account) {
  return issue(sql, 'backup', account.email, account.id)
}

// The server stores a commitment only. Knowing the configured digest, the
// designated email, a demo role, or an ordinary invitation does not grant access.
export function ownerCommitment(email, expiry, code) {
  return hash(ownerCommitmentMessage(normalizeEmail(email), expiry, code))
}

export function ownerInvitation(email, token, env = process.env) {
  const setting = env.BACKPIECE_OWNER_INVITE || ''
  if (!/^\d{10}:[a-f0-9]{64}$/.test(setting) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token.trim()))
    return false
  const [expiry, digest] = setting.split(':')
  const remaining = Number(expiry) - Math.floor(Date.now() / 1000)
  if (remaining <= 0 || remaining > 72 * 3600) return false
  const expected = ownerCommitment(email, expiry, token)
  return timingSafeEqual(Buffer.from(expected), Buffer.from(digest))
}

export async function claimOwner(sql, account, token) {
  if (!ownerInvitation(account.email, token)) throw Error(invalidCode)
  const rows = await sql('insert into evaluation_owner(account_id) values ($1) on conflict do nothing returning account_id', [account.id])
  if (!rows.length) throw Error(invalidCode)
}
