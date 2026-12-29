import { readBackup, restore } from '../lib/storage/backup.mjs'
import { transaction } from '../lib/db.mjs'

const path = process.argv[2]
const allow = process.env.BACKPIECE_RESTORE_ALLOW === 'isolated-test'
if (!path || !allow) {
  console.error('Set BACKPIECE_RESTORE_ALLOW=isolated-test and pass a backup JSON path.')
  process.exitCode = 1
} else if (process.env.DATABASE_URL?.trim() && !process.env.BACKPIECE_RESTORE_HOSTED) {
  console.error('Refusing hosted restore without BACKPIECE_RESTORE_HOSTED.')
  process.exitCode = 1
} else {
  const dump = await readBackup(path)
  await transaction((sql) => restore(sql, dump))
  console.log('restore: ok')
  await globalThis.backpieceLocal?.close?.()
  await globalThis.backpiecePool?.end?.()
}