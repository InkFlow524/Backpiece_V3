import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertReleaseApiNotLoopback,
  assertSourceBackpieceWeb,
  assertXcodeProjectEmbedsWeb,
  parseReleaseApiBase,
} from '../scripts/ios-bundle-guard.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const pbx = join(root, 'ios/Backpiece.xcodeproj/project.pbxproj')

test('parseReleaseApiBase prefers BACKPIECE_API_BASE', () => {
  assert.equal(parseReleaseApiBase({ BACKPIECE_API_BASE: 'https://api.example.com/' }), 'https://api.example.com')
  assert.equal(parseReleaseApiBase({ BACKPIECE_API_HOST: 'api.example.com' }), 'https://api.example.com')
})

test('Release rejects loopback API configuration', () => {
  assert.throws(
    () => assertReleaseApiNotLoopback({ BACKPIECE_API_BASE: 'http://127.0.0.1:3000' }),
    /loopback/i,
  )
  assert.throws(
    () => assertReleaseApiNotLoopback({ BACKPIECE_API_HOST: 'api.example.com', BACKPIECE_MOBILE_LOOPBACK: '1' }),
    /BACKPIECE_MOBILE_LOOPBACK/i,
  )
  assert.doesNotThrow(() => assertReleaseApiNotLoopback({ BACKPIECE_API_BASE: 'https://api.example.com' }))
})

test('source BackpieceWeb passes when mobile bundle exists', () => {
  if (!existsSync(join(root, 'ios/BackpieceWeb/index.html'))) {
    return assert.ok(true, 'bundle optional in CI without mobile:bundle')
  }
  const { bytes } = assertSourceBackpieceWeb()
  assert.ok(bytes > 500_000)
})

test('committed Xcode project embeds BackpieceWeb resources', () => {
  assert.doesNotThrow(() => assertXcodeProjectEmbedsWeb(pbx))
})