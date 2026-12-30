// Trusted operator only, never imported by the server or browser. Use a private
// terminal and deliver codes out of band to the intended mailbox, never in logs.
import { transaction } from '../db.mjs'
import { issueInvite, mailboxCode, normalizeEmail } from './tokens.mjs'

const [kind, address] = process.argv.slice(2)
try {
  if (!process.env.DATABASE_URL && !process.env.BACKPIECE_DB)
    throw Error('Explicitly select DATABASE_URL or an offline BACKPIECE_DB before issuing codes.')
  if (!['invite', 'verification', 'recovery', 'revoke'].includes(kind))
    throw Error('Usage: node lib/privacy/operator.mjs invite|verification|recovery|revoke <email>')
  const email = normalizeEmail(address)
  const result = await transaction(async (sql) => {
    if (kind === 'revoke') {
      await sql("delete from account_tokens where email=$1 and kind='invite'", [email])
      return { revoked: true }
    }
    return kind === 'invite' ? issueInvite(sql, email) : mailboxCode(sql, kind, email)
  })
  if (!result) throw Error('Account not eligible. Recovery requires a previously verified email.')
  process.stdout.write(JSON.stringify(result) + '\n')
} catch (err) {
  console.error(err.constructor === Error && !err.code ? err.message : 'Could not issue code. Check the database.')
  process.exitCode = 1
} finally {
  await globalThis.backpiecePool?.end()
  await (await globalThis.backpieceLocal?.catch(() => null))?.close()
}
