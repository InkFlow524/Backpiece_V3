import { writeBackup, collect } from '../lib/storage/backup.mjs'
import { transaction } from '../lib/db.mjs'

const path = process.argv[2]
if (!path) {
  console.error('Usage: node scripts/backup.mjs <output.json>')
  process.exitCode = 1
} else {
  const dump = await transaction((sql) => collect(sql))
  const info = await writeBackup(path, dump)
  console.log(JSON.stringify({ ...info, networks: dump.tables.networks?.length ?? 0 }))
  await globalThis.backpieceLocal?.close?.()
  await globalThis.backpiecePool?.end?.()
}