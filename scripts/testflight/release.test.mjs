import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkApp, operation, release, settings } from './release.mjs'

const env = {
  BACKPIECE_HOST: 'fixture.backpiece.com',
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

test('rejects malformed settings, a simulator or phone-only app, and unsafe operations', () => {
  for (const host of ['', 'http://site.com', 'localhost', '127.0.0.1', 'a.local', 'a..com', 'test.com:80', 'a.com/path', 'a.com?q', 'example.com']) {
    assert.throws(() => settings({ ...env, BACKPIECE_HOST: host }), /BACKPIECE_HOST/)
  }
  for (const key of Object.keys(env)) assert.throws(() => settings({ ...env, [key]: '' }))
  for (const patch of [{ UIDeviceFamily: [1] }, { DTPlatformName: 'iphonesimulator' }, { CFBundleVersion: '43' }]) {
    assert.throws(() => checkApp({ ...info, ...patch }, config))
  }
  for (const argv of [['publish'], ['validate', '--external-beta'], ['upload', '--yes'], ['upload', '--external-beta', '--provision']]) {
    assert.throws(() => operation(argv))
  }
})

test('only plan works without a Mac terminal; no credentials needed', () => {
  const cli = fileURLToPath(new URL('release.mjs', import.meta.url))
  const invoke = action => spawnSync(process.execPath, [cli, action], { env: { ...env, CI: '1' }, encoding: 'utf8' })
  assert.match(invoke('plan').stdout, /generic\/platform=iOS/)
  for (const action of ['archive', 'validate', 'upload']) assert.match(invoke(action).stderr, /interactive Mac/)
})

// Only fixture files and fake tools. No Xcode, credentials, network or accounts.
function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'backpiece-release-'))
  t.after(() => rmSync(tmp, { recursive: true }))
  const dir = join(tmp, 'build')
  const ipa = join(dir, 'export/Backpiece.ipa')
  const calls = []
  const tools = {
    readPlist: () => info,
    run(...args) {
      calls.push(args)
      if (args.at(-1) === 'archive') {
        const app = join(dir, 'Backpiece.xcarchive/Products/Applications/Backpiece.app')
        mkdirSync(app, { recursive: true })
        writeFileSync(join(app, 'Backpiece'), 'signed')
      } else if (args.at(-1).endsWith('/Export.plist')) {
        mkdirSync(join(dir, 'export'))
        writeFileSync(ipa, 'binary')
      }
    },
    altool: (...args) => calls.push(args),
  }
  return { dir, ipa, calls, tools, step: (...args) => release(operation(args), dir, config, tools) }
}

test('local archive → separate validation → internal-only Xcode upload, never auto-retry', t => {
  const { dir, ipa, calls, tools, step } = fixture(t)
  step('archive')
  assert.equal(calls.length, 2)
  assert(calls[0].includes('CODE_SIGN_STYLE=Automatic'))
  assert(calls[0].includes(`BACKPIECE_HOST=${config.host}`))
  assert(!calls.flat().includes('-allowProvisioningUpdates'))
  assert.match(readFileSync(join(dir, 'Export.plist'), 'utf8'), /<string>export<\/string>/)
  assert.throws(() => step('upload'), /Validate/)
  const original = tools.altool
  tools.altool = () => { throw Error('validation rejected') }
  assert.throws(() => step('validate'), /rejected/)
  assert.throws(() => step('upload'), /Validate/)
  tools.altool = original
  step('validate')
  assert.deepEqual(calls.at(-1), ['--validate-app', ipa])
  step('upload')
  assert(calls.at(-1).includes('-exportArchive'))
  const plist = readFileSync(join(dir, 'InternalUpload.plist'), 'utf8')
  assert.match(plist, /<key>testFlightInternalTestingOnly<\/key><true\/>/)
  assert.match(plist, /<key>manageAppVersionAndBuildNumber<\/key><false\/>/)
  assert.throws(() => step('upload', '--external-beta'), /EEXIST/)
  assert.equal(calls.length, 4)
})

test('external beta is explicit; changed input, archive or IPA invalidates the release', t => {
  const { dir, ipa, calls, step, tools } = fixture(t)
  step('archive', '--provision')
  assert(calls.slice(0, 2).every(args => args.includes('-allowProvisioningUpdates')))
  step('validate')
  const operationArgs = operation(['upload', '--external-beta'])
  assert.throws(() => release(operationArgs, dir, { ...config, host: 'another.host' }, tools), /changed/)
  writeFileSync(ipa, 'altered')
  assert.throws(() => step('upload', '--external-beta'), /changed/)
  writeFileSync(ipa, 'binary')
  const app = join(dir, 'Backpiece.xcarchive/Products/Applications/Backpiece.app/Backpiece')
  writeFileSync(app, 'other')
  assert.throws(() => step('upload'), /changed/)
  writeFileSync(app, 'signed')
  step('upload', '--external-beta')
  assert.deepEqual(calls.at(-1), ['--upload-app', ipa])
  assert.equal(calls.length, 4)
})
