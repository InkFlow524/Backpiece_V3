import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyBundledUIPaths, verifyOfflineBundle } from '../scripts/mobile-bundle.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = join(root, 'ios/BackpieceWeb')

test('bundled UI keeps Next root paths and no stray remote assets', async (t) => {
  if (!existsSync(join(bundle, 'index.html'))) {
    t.skip('Run BACKPIECE_MOBILE_LOOPBACK=1 npm run mobile:bundle after npm run build')
    return
  }
  const manifest = JSON.parse(await readFile(join(bundle, 'bundle.json'), 'utf8'))
  assert.equal(manifest.uiOrigin, 'backpiece-bundle://localhost/')
  const layout = await verifyBundledUIPaths(bundle)
  assert.equal(layout.length, 0, layout.join('\n'))
  const remote = await verifyOfflineBundle(bundle, manifest.apiOrigin)
  assert.equal(remote.length, 0, remote.map((r) => `${r.url} in ${r.path}`).join('\n'))
})