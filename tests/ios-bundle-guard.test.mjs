import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertBundledApiOriginMatches,
  assertReleaseApiNotLoopback,
  assertReleaseHybridReady,
  assertSourceBackpieceWeb,
  assertXcodeProjectEmbedsWeb,
  parseExplicitReleaseApiBase,
} from '../scripts/ios-bundle-guard.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const pbx = join(root, 'ios/Backpiece.xcodeproj/project.pbxproj')

const verified = {
  BACKPIECE_API_BASE: 'https://api.verified-operator.example',
  BACKPIECE_RELEASE_API_DIAGNOSTIC: '1',
}

test('Release API requires explicit BACKPIECE_API_BASE (no host-only fallback)', () => {
  assert.throws(() => parseExplicitReleaseApiBase({ BACKPIECE_API_HOST: 'api.example.com' }), /BACKPIECE_API_BASE/)
  assert.throws(() => parseExplicitReleaseApiBase({ ...verified, BACKPIECE_API_BASE: 'api.verified-operator.example' }), /https/)
  assert.throws(
    () => parseExplicitReleaseApiBase({ BACKPIECE_API_BASE: 'https://api.backpiece.app' }),
    /sample or diagnostic/i,
  )
  assert.equal(
    parseExplicitReleaseApiBase(verified),
    'https://api.verified-operator.example',
  )
})

test('Release rejects loopback API configuration', () => {
  for (const host of ['localhost', '127.0.0.2', '[::1]', '[::ffff:127.0.0.1]']) {
    assert.throws(() => parseExplicitReleaseApiBase({ ...verified, BACKPIECE_API_BASE: `https://${host}` }), /loopback/)
  }
  assert.throws(
    () => assertReleaseApiNotLoopback({ BACKPIECE_API_BASE: 'http://127.0.0.1:3000' }),
    /loopback|https/i,
  )
  assert.throws(
    () => assertReleaseApiNotLoopback({
      BACKPIECE_API_BASE: 'https://api.verified-operator.example',
      BACKPIECE_MOBILE_LOOPBACK: '1',
      BACKPIECE_RELEASE_API_DIAGNOSTIC: '1',
    }),
    /BACKPIECE_MOBILE_LOOPBACK/i,
  )
  assert.doesNotThrow(() => assertReleaseApiNotLoopback(verified))
})

test('Release checks the copied UI, not just the source tree or manifest', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'backpiece-web-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const check = () => assertReleaseHybridReady(verified, folder)
  assert.throws(check, /index.html/)
  mkdirSync(join(folder, '_next/static/chunks'), { recursive: true })
  writeFileSync(join(folder, '_next/static/chunks/main.js'), ' '.repeat(500_000))
  const index = join(folder, 'index.html')
  writeFileSync(index, '<script>window.__BACKPIECE_API_ORIGIN__="http://127.0.0.1:3000";</script>')
  assert.throws(check, /bundle.json/)
  const manifest = join(folder, 'bundle.json')
  const apiOrigin = verified.BACKPIECE_API_BASE
  writeFileSync(manifest, JSON.stringify({ apiOrigin, uiOrigin: 'https://site.example/' }))
  assert.throws(check, /local UI origin/)
  writeFileSync(manifest, JSON.stringify({ apiOrigin, uiOrigin: 'backpiece-bundle://localhost/' }))
  assert.throws(check, /index.html does not match/)
  writeFileSync(index, `<script>window.__BACKPIECE_API_ORIGIN__="${apiOrigin}";</script>`)
  assert.equal(check(), apiOrigin)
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

test('bundled apiOrigin must match configured Release API', () => {
  const manifest = join(root, 'ios/BackpieceWeb/bundle.json')
  if (!existsSync(manifest)) return
  const saved = readFileSync(manifest, 'utf8')
  try {
    const { apiOrigin } = JSON.parse(saved)
    if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(apiOrigin)) {
      assert.throws(
        () => assertBundledApiOriginMatches({ BACKPIECE_API_BASE: 'https://api.verified-operator.example', BACKPIECE_RELEASE_API_DIAGNOSTIC: '1' }),
        /does not match/i,
      )
      return
    }
    assert.doesNotThrow(() => assertBundledApiOriginMatches({
      BACKPIECE_API_BASE: apiOrigin,
      BACKPIECE_RELEASE_API_DIAGNOSTIC: '1',
    }))
    assert.throws(
      () => assertBundledApiOriginMatches({
        BACKPIECE_API_BASE: 'https://other.api.example',
        BACKPIECE_RELEASE_API_DIAGNOSTIC: '1',
      }),
      /does not match/i,
    )
  } finally {
    writeFileSync(manifest, saved)
  }
})