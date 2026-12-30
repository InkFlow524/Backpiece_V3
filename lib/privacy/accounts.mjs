import { now } from '../common.mjs'
import { requestDeletion } from './controls.mjs'
import { completeMemberDeletion } from './deletion.mjs'
import {
  checkPassword, claimOwner, consume, invalidCode, issueBackup, issueInvite, mailboxCode, normalizeEmail,
  ownerInvitation, passwordHash, redeemRecovery, replacePassword,
} from './tokens.mjs'

export async function insertAccount(sql, id, { email, password }, a) {
  if (a.adult !== 'yes' && a.adult !== true) throw Error('Confirm you are at least 18 to register.')
  const owner = ownerInvitation(email, a.invite)
  if (!owner) await consume(sql, a.invite, 'invite', email)
  const added = await sql(
    `insert into accounts(id,email,password_hash,adult_confirmed_at) values ($1,$2,$3,now())
      on conflict do nothing returning id`, [id, email, password],
  )
  if (!added.length) throw Error('Registration unavailable. Check the invitation or sign in instead.')
  if (owner) await claimOwner(sql, { id, email }, a.invite)
}

export async function getAccount(sql, id, lock = false) {
  const [row] = await sql(
    `select id,email,email_verified_at,password_hash,deletion_requested_at,
        exists(select 1 from evaluation_owner where account_id=accounts.id) as designated
      from accounts where id=$1 ${lock ? 'for update' : ''}`, [id],
  )
  if (!row) throw Error('Please sign in again.')
  return row
}

export function isAdmin(account) {
  return !!account && !account.deletion_requested_at && (account.designated ||
    (process.env.BACKPIECE_ADMIN_IDS || '').split(',').some((v) => v.trim() === account.id))
}

export async function accountView(sql, account, ctx) {
  if (ctx.demo) return { admin: ctx.admin, mail: ctx.mail }
  const [{ devices }] = await sql(
    `select count(*) as devices from sessions where network='public' and actor=$1 and expires>now()`, [account.id],
  )
  const bootstrap = !ctx.admin && !!process.env.BACKPIECE_OWNER_INVITE &&
    !(await sql('select 1 from evaluation_owner')).length
  return { admin: ctx.admin, email: account.email, verified: !!account.email_verified_at,
    mail: ctx.mail, devices: Number(devices), bootstrap }
}

export async function actAccount(s, me, a, ctx, account, session) {
  const { sql } = ctx
  if (['account.recover', 'account.reset'].includes(a.type)) {
    if (!ctx.demo) throw Error('Sign out before recovering an account.')
    if (a.type === 'account.reset') {
      await redeemRecovery(sql, a.email, a.code, await passwordHash(a.password))
      return { message: 'Password reset. Sign in with your new password.' }
    }
    if (!ctx.mail) return { message: 'Email is off. Use a saved recovery key.' }
    const email = normalizeEmail(a.email)
    const code = await mailboxCode(sql, 'recovery', email)
    if (code) ctx.delivery = { network: 'public', email, kind: 'recovery', code: code.token }
    return { message: 'If the address is verified, look for a code in your inbox.' }
  }
  const deletion = ['account.delete', 'account.cancelDeletion', 'account.erase'].includes(a.type)
  if (ctx.demo) {
    if (deletion) return requestDeletion(s, me, a.type === 'account.cancelDeletion')
    throw Error('This action requires a registered account.')
  }
  if (a.type === 'account.verification') {
    if (!ctx.mail) return { message: 'Email delivery is off. No code was sent.' }
    const code = await mailboxCode(sql, 'verification', account.email)
    if (!code) throw Error('This address is already verified.')
    ctx.delivery = { network: 'public', email: account.email, kind: 'verification', code: code.token }
    return { message: 'Check your email for a verification code.' }
  }
  if (a.type === 'account.verify') {
    await consume(sql, a.code, 'verification', account.email, me.id)
    await sql('update accounts set email_verified_at=now() where id=$1', [me.id])
    return { message: 'Email verified.' }
  }
  await checkPassword(a.current, account.password_hash)
  if (a.type === 'account.erase') {
    const request = s.deletionRequests?.find((r) => r.owner === me.id && ['requested', 'reviewing'].includes(r.status))
    if (!request) throw Error('Start from Request deletion before completing erasure.')
    await completeMemberDeletion(sql, s, me.id)
    Object.assign(request, { status: 'completed', reviewer: me.id, updated: now() })
    return { message: 'Account erased from Backpiece. Project payment records needed for bookkeeping may remain anonymized.' }
  }
  if (deletion) {
    const cancel = a.type === 'account.cancelDeletion'
    await sql('update accounts set deletion_requested_at=case when $1 then null else now() end where id=$2', [cancel, me.id])
    return requestDeletion(s, me, cancel)
  }
  switch (a.type) {
    case 'account.backup':
      return { ...await issueBackup(sql, account), message: 'Store your new recovery key safely.' }
    case 'account.password':
      if (a.password === a.current) throw Error('Choose a different password.')
      await replacePassword(sql, me.id, await passwordHash(a.password))
      return { message: 'Password changed. Previous sessions and recovery keys revoked.' }
    case 'account.devices':
      await sql("delete from sessions where network='public' and actor=$1 and token_hash<>$2", [me.id, session.token_hash])
      return { message: 'Other devices signed out.' }
    case 'account.owner':
      await claimOwner(sql, account, a.invite)
      return { message: 'Owner invitation redeemed.' }
    case 'account.invite':
    case 'account.revokeInvite':
      if (!ctx.admin) throw Error('Administrator access required.')
      if (a.type === 'account.invite') return { ...await issueInvite(sql, a.email), message: 'Invitation created.' }
      await sql("delete from account_tokens where kind='invite' and email=$1", [normalizeEmail(a.email)])
      return { message: 'Any unused invitation for that address was revoked.' }
    default:
      throw Error(invalidCode)
  }
}
