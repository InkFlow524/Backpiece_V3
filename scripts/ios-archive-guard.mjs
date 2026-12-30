// Xcode Archive: check the copied resources and processed plist before signing.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { assertReleaseHybridReady, requireValue } from './ios-bundle-guard.mjs'
import { assertArchivedHybridPlist } from './testflight/release.mjs'

try {
  const env = process.env
  if (env.BACKPIECE_RELEASE_API_DIAGNOSTIC) {
    requireValue(env.BACKPIECE_RELEASE_API_DIAGNOSTIC === '1' && env.CODE_SIGNING_ALLOWED === 'NO',
      'BACKPIECE_RELEASE_API_DIAGNOSTIC=1 is only for unsigned archive checks.')
  }
  const folder = join(env.TARGET_BUILD_DIR, env.UNLOCALIZED_RESOURCES_FOLDER_PATH, 'BackpieceWeb')
  const apiBase = assertReleaseHybridReady(env, folder)
  const plist = join(env.TARGET_BUILD_DIR, env.INFOPLIST_PATH)
  const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }))
  assertArchivedHybridPlist(info, { apiBase })
} catch (error) {
  console.error(`error: Backpiece archive: ${error.message}`)
  process.exitCode = 1
}
