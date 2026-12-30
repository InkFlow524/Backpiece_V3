import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyBundledUIPaths, verifyOfflineBundle } from '../scripts/mobile-bundle.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = join(root, 'ios/BackpieceWeb')

test('bundled workspace has no stray remote asset URLs', async (t) => {
  if (!existsSync(join(bundle, 'index.html'))) {
    t.skip('Run BACKPIECE_MOBILE_LOOPBACK=1 npm run mobile:bundle after npm run build')
    return
  }
  const manifest = JSON.parse(await (await import('node:fs/promises')).readFile(join(bundle, 'bundle.json'), 'utf8'))
  const remote = await verifyOfflineBundle(bundle, manifest.apiOrigin)
  assert.equal(remote.length, 0, remote.map((r) => `${r.url} in ${r.path}`).join('\n'))
  const layout = await verifyBundledUIPaths(bundle)
  assert.equal(layout.length, 0, layout.join('\n'))
})