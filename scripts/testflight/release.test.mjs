import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  archiveArgs,
  assertArchivedHybridPlist,
  assertUploadPath,
  checkApp,
  exportOptions,
  operation,
  release,
  settings,
} from './release.mjs'

const env = {
  BACKPIECE_HOST: 'fixture.backpiece.com',
  BACKPIECE_API_BASE: 'https://api.fixture.example',
  BACKPIECE_RELEASE_API_DIAGNOSTIC: '1',
  PRODUCT_BUNDLE_IDENTIFIER: 'org.example.backpiece',
  DEVELOPMENT_TEAM: 'A123456789',
  CURRENT_PROJECT_VERSION: '42',
  MARKETING_VERSION: '1.0.0',
}
const config = settings(env)
const info = {
  CFBundleIdentifier: config.bundle, CFBundleVersion: config.build,
  CFBundleShortVersionString: config.version, DTPlatformName: 'iphoneos', UIDeviceFamily: [1, 2],
}

test('release archive uses local bundle without a second public web host', () => {
  const args = archiveArgs(config, '/tmp/x.xcarchive')
  assert.ok(args.includes('BACKPIECE_BUNDLE_MODE=local'))
  const hostFlag = args.find((a) => a.startsWith('BACKPIECE_HOST='))
  assert.ok(hostFlag)
  assert.equal(hostFlag, 'BACKPIECE_HOST=')
  assert.ok(args.some(a => a.startsWith('BACKPIECE_API_BASE=')))
  assert.equal(args.find(a => a.startsWith('BACKPIECE_API_HOST=')), 'BACKPIECE_API_HOST=api.fixture.example')
  assert.ok(!args.some(a => a === 'BACKPIECE_API_HOST=fixture.backpiece.com'))
})

test('archived plist must use local UI and match configured API base', () => {
  const cfg = { ...config, apiBase: 'https://api.fixture.example' }
  assert.doesNotThrow(() => assertArchivedHybridPlist({
    BackpieceBundleMode: 'local',
    BackpieceHost: '',
    BackpieceAPIBase: 'https://api.fixture.example',
  }, cfg))
  assert.throws(() => assertArchivedHybridPlist({
    BackpieceBundleMode: 'local',
    BackpieceHost: 'fixture.backpiece.com',
    BackpieceAPIBase: 'https://api.fixture.example',
  }, cfg), /remote web UI/i)
  assert.throws(() => assertArchivedHybridPlist({
    BackpieceBundleMode: 'local',
    BackpieceHost: '',
    BackpieceAPIBase: 'https://wrong.example',
  }, cfg), /BackpieceAPIBase/)
})

test('rejects malformed settings, simulator builds, and unsafe flags', () => {
  for (const host of ['', 'http://site.com', 'localhost', '127.0.0.1', 'a.local', 'a..com', 'test.com:80', 'a.com/path', 'a.com?q', 'example.com']) {
    assert.throws(() => settings({ ...env, BACKPIECE_HOST: host }), /BACKPIECE_HOST/)
  }
  assert.throws(() => settings({ ...env, BACKPIECE_API_BASE: '' }), /BACKPIECE_API_BASE/)
  assert.throws(
    () => settings({ ...env, BACKPIECE_API_BASE: 'https://api.backpiece.app', BACKPIECE_RELEASE_API_DIAGNOSTIC: '' }),
    /sample or diagnostic/i,
  )
  assert.throws(
    () => settings({ ...env, BACKPIECE_API_BASE: 'https://fixture.backpiece.com', BACKPIECE_HOST: 'fixture.backpiece.com' }),
    /marketing|BACKPIECE_HOST/i,
  )
  for (const key of ['BACKPIECE_HOST', 'PRODUCT_BUNDLE_IDENTIFIER', 'DEVELOPMENT_TEAM', 'CURRENT_PROJECT_VERSION', 'MARKETING_VERSION']) {
    assert.throws(() => settings({ ...env, [key]: '' }))
  }
  for (const patch of [{ UIDeviceFamily: [1] }, { DTPlatformName: 'iphonesimulator' }, { CFBundleVersion: '43' }]) {
    assert.throws(() => checkApp({ ...info, ...patch }, config))
  }
  for (const argv of [['publish'], ['validate', '--internal-only'], ['upload', '--yes'], ['upload', '--provision'], ['upload', '--external-beta']]) {
    assert.throws(() => operation(argv))
  }
})

test('export options: external never sets internal-only; internal upload requires the flag', () => {
  assert.doesNotMatch(exportOptions('T', { upload: false }), /testFlightInternalTestingOnly/)
  assert.throws(() => exportOptions('T', { upload: false, internalOnly: true }))
  assert.throws(() => exportOptions('T', { upload: true, internalOnly: false }))
  assert.match(exportOptions('T', { upload: true, internalOnly: true }), /testFlightInternalTestingOnly/)
  assert.equal(assertUploadPath(false), 'altool-upload-app-store-connect')
  assert.equal(assertUploadPath(true), 'xcodebuild-upload-internal-only')
})

test('default upload is external; internal-only is explicit', () => {
  assert.deepEqual(operation(['upload']).audience, 'external')
  assert.deepEqual(operation(['upload', '--internal-only']).audience, 'internal-only')
})

test('only plan works without a Mac terminal', () => {
  const cli = fileURLToPath(new URL('release.mjs', import.meta.url))
  const invoke = action => spawnSync(process.execPath, [cli, action], { env: { ...env, CI: '1' }, encoding: 'utf8' })
  assert.match(invoke('plan').stdout, /external TestFlight/)
  assert.match(invoke('plan').stdout, /--internal-only/)
  for (const action of ['archive', 'validate', 'upload']) assert.match(invoke(action).stderr, /interactive Mac/)
})

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'backpiece-release-'))
  t.after(() => rmSync(tmp, { recursive: true }))
  const dir = join(tmp, 'build')
  const ipa = join(dir, 'export/Backpiece.ipa')
  const calls = []
  const hybridPlist = {
    ...info,
    BackpieceBundleMode: 'local',
    BackpieceHost: '',
    BackpieceAPIBase: config.apiBase,
  }
  const tools = {
    readPlist: () => hybridPlist,
    run(...args) {
      calls.push(args)
      if (args.at(-1) === 'archive') {
        const app = join(dir, 'Backpiece.xcarchive/Products/Applications/Backpiece.app')
        mkdirSync(app, { recursive: true })
        writeFileSync(join(app, 'Backpiece'), 'signed')
      } else if (String(args.at(-1)).endsWith('Export.plist')) {
        mkdirSync(join(dir, 'export'), { recursive: true })
        writeFileSync(ipa, 'binary')
      }
    },
    altool: (...args) => calls.push(args),
  }
  tools.assertHybridReady = () => {}
  tools.assertArchivedWeb = () => {}
  return { dir, ipa, calls, tools, step: (...args) => release(operation(args), dir, config, tools) }
}

test('external beta path: archive → validate → altool upload (no internal-only plist)', t => {
  const { dir, ipa, calls, tools, step } = fixture(t)
  step('archive')
  assert.match(readFileSync(join(dir, 'Export.plist'), 'utf8'), /<string>export<\/string>/)
  assert.doesNotMatch(readFileSync(join(dir, 'Export.plist'), 'utf8'), /testFlightInternalTestingOnly/)
  step('validate')
  assert.equal(readFileSync(join(dir, 'upload-audience.txt'), 'utf8'), 'external')
  assert.deepEqual(calls.at(-1), ['--validate-app', ipa])
  step('upload')
  assert.deepEqual(calls.at(-1), ['--upload-app', ipa])
  assert.equal(readFileSync(join(dir, 'upload-attempt'), 'utf8'), 'external')
  assert.equal(existsSync(join(dir, 'InternalUpload.plist')), false)
  assert.throws(() => step('upload'), /EEXIST/)
})

test('internal-only path is explicit and blocks external audience mismatch', t => {
  const { dir, ipa, calls, step } = fixture(t)
  step('archive')
  step('validate')
  assert.throws(() => step('upload', '--internal-only'), /audience changed/)
  writeFileSync(join(dir, 'upload-audience.txt'), 'internal-only')
  step('upload', '--internal-only')
  assert(calls.at(-1).includes('-exportArchive'))
  const plist = readFileSync(join(dir, 'InternalUpload.plist'), 'utf8')
  assert.match(plist, /testFlightInternalTestingOnly/)
  assert.throws(() => {
    const bad = fixture(t)
    bad.step('archive')
    bad.step('validate')
    bad.step('upload', '--internal-only')
  })
})

test('fingerprint invalidates tampered archive or IPA', t => {
  const { dir, ipa, step, tools } = fixture(t)
  step('archive', '--provision')
  step('validate')
  writeFileSync(ipa, 'altered')
  assert.throws(() => step('upload'), /changed/)
  writeFileSync(ipa, 'binary')
  writeFileSync(join(dir, 'Backpiece.xcarchive/Products/Applications/Backpiece.app/Backpiece'), 'other')
  assert.throws(() => step('upload'), /changed/)
})