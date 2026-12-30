import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import {
  assertArchivedAppContainsWeb,
  assertReleaseHybridReady,
  parseExplicitReleaseApiBase,
} from '../ios-bundle-guard.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const project = 'ios/Backpiece.xcodeproj'
const usage = `node scripts/testflight/release.mjs plan | archive [--provision] | validate | upload [--internal-only] [--provision]
See scripts/testflight/README.md. Default upload = external TestFlight (not App Store release). Only plan is noninteractive.`

function requireValue(condition, message) {
  if (!condition) throw Error(message)
}

export function settings(env) {
  const { BACKPIECE_HOST: host,
    PRODUCT_BUNDLE_IDENTIFIER: bundle, DEVELOPMENT_TEAM: team,
    CURRENT_PROJECT_VERSION: build, MARKETING_VERSION: version } = env
  requireValue(host && host.length <= 253 && host.includes('.') &&
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    /^[a-z]/.test(host.split('.').at(-1)) &&
    !/(^|\.)(localhost|local|invalid|test|example|example\.(com|org|net))$/.test(host),
  'Set BACKPIECE_HOST to the approved lowercase HTTPS hostname only (no scheme, port or path). This is for App Store Connect / hosted legal pages — not the API.')
  requireValue(bundle && /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundle), 'Invalid PRODUCT_BUNDLE_IDENTIFIER.')
  requireValue(team && /^[A-Z0-9]{10}$/.test(team), 'Invalid DEVELOPMENT_TEAM.')
  requireValue(version && /^\d+(?:\.\d+){1,2}$/.test(version),
    'Use MARKETING_VERSION like the Xcode project (e.g. 3.0 or 1.0.0).')
  requireValue(build && /^[1-9]\d{0,3}(?:\.\d{1,2}){0,2}$/.test(build), 'Use a unique numeric CURRENT_PROJECT_VERSION.')
  const apiBase = parseExplicitReleaseApiBase(env)
  return { host, apiBase, bundle, team, build, version }
}

/** @returns {{ action: string, internalOnly: boolean, provision: boolean, audience: 'external' | 'internal-only' }} */
export function operation([action = 'help', ...flags]) {
  requireValue(!flags.includes('--external-beta'),
    'Removed: default upload is external TestFlight. Use --internal-only only for App Store Connect team testers.')
  const internalOnly = flags.includes('--internal-only')
  const provision = flags.includes('--provision')
  const extra = Number(internalOnly) + Number(provision)
  requireValue(['help', 'plan', 'archive', 'validate', 'upload'].includes(action) && flags.length === extra &&
    (!internalOnly || action === 'upload') &&
    (!provision || action === 'archive' || (action === 'upload' && internalOnly)), usage)
  return { action, internalOnly, provision, audience: internalOnly ? 'internal-only' : 'external' }
}

export function exportOptions(team, { upload = false, internalOnly = false } = {}) {
  requireValue(!internalOnly || upload, 'testFlightInternalTestingOnly applies only to an Xcode upload step.')
  requireValue(!upload || internalOnly, 'External TestFlight upload uses altool on the exported IPA, not testFlightInternalTestingOnly.')
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>${upload ? 'upload' : 'export'}</string>
${internalOnly ? '<key>testFlightInternalTestingOnly</key><true/>' : ''}
<key>teamID</key><string>${team}</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>`
}

export function assertUploadPath(internalOnly) {
  if (internalOnly) {
    const plist = exportOptions('TEAMID', { upload: true, internalOnly: true })
    requireValue(plist.includes('testFlightInternalTestingOnly'), 'Internal-only plist missing testFlightInternalTestingOnly.')
    requireValue(!plist.includes('altool'), '') // documentation guard in tests
    return 'xcodebuild-upload-internal-only'
  }
  const exportPlist = exportOptions('TEAMID', { upload: false })
  requireValue(!exportPlist.includes('testFlightInternalTestingOnly'),
    'External path must never set testFlightInternalTestingOnly on export.')
  return 'altool-upload-app-store-connect'
}

export function assertLocalReleaseBundle(env = process.env) {
  assertReleaseHybridReady(env)
}

export function assertArchivedHybridPlist(info, config) {
  requireValue(String(info.BackpieceBundleMode || '').toLowerCase() === 'local',
    'Release archive must set BackpieceBundleMode=local (bundled UI only).')
  requireValue(!String(info.BackpieceHost || '').trim(),
    'Release archive must leave BackpieceHost empty so the app does not fall back to a remote web UI.')
  const configured = config.apiBase.replace(/\/$/, '')
  requireValue(configured, 'BACKPIECE_API_BASE is required for Release — there is no fallback to BACKPIECE_HOST or bundle id.')
  const embedded = String(info.BackpieceAPIBase || '').replace(/\/$/, '')
  requireValue(embedded && embedded === configured,
    `Archived BackpieceAPIBase (${embedded || '(empty)'}) must match configured release API (${configured}).`)
  const apiHost = String(info.BackpieceAPIHost || '').trim()
  const expectedHost = new URL(configured).hostname
  requireValue(!apiHost || apiHost === expectedHost,
    `Archived BackpieceAPIHost must be empty or ${expectedHost} (derived from BACKPIECE_API_BASE only).`)
}

export function archiveArgs({ bundle, team, version, build, apiBase }, archive) {
  const apiHost = new URL(apiBase).hostname
  return ['-project', project, '-scheme', 'Backpiece', '-configuration', 'Release',
    '-destination', 'generic/platform=iOS', '-archivePath', archive,
    'BACKPIECE_BUNDLE_MODE=local', 'BACKPIECE_HOST=',
    `BACKPIECE_API_BASE=${apiBase}`, `BACKPIECE_API_HOST=${apiHost}`,
    `PRODUCT_BUNDLE_IDENTIFIER=${bundle}`, `DEVELOPMENT_TEAM=${team}`, `CURRENT_PROJECT_VERSION=${build}`,
    `MARKETING_VERSION=${version}`, 'CODE_SIGN_STYLE=Automatic', 'archive']
}

function run(...args) {
  execFileSync('/usr/bin/xcrun', args, { cwd: root, stdio: 'inherit' })
}

function checkToolchain(internalOnlyUpload) {
  const xcode = flag => {
    const result = spawnSync('/usr/bin/xcrun', ['xcodebuild', flag], { encoding: 'utf8' })
    requireValue(result.status === 0, `Check xcodebuild ${flag} and the selected developer directory.`)
    return result.stdout + result.stderr
  }
  requireValue(/^Xcode 27\.2(?:\.\d+)?\n/m.test(xcode('-version')), 'Select the approved release Xcode 27.2 toolchain.')
  if (internalOnlyUpload) {
    requireValue(xcode('-help').includes('testFlightInternalTestingOnly'), 'Cannot confirm internal-only support. Stop.')
  }
}

export function checkApp(info, config) {
  requireValue(info.CFBundleIdentifier === config.bundle && info.CFBundleVersion === config.build &&
    info.CFBundleShortVersionString === config.version, 'Archived app identity differs from requested settings.')
  requireValue(info.DTPlatformName === 'iphoneos' && info.UIDeviceFamily?.includes(1) &&
    info.UIDeviceFamily.includes(2), 'Expected a universal iOS and iPadOS device build.')
}

export function fingerprint(dir, config) {
  const hash = createHash('sha256').update(JSON.stringify(config))
  for (const name of ['Backpiece.xcarchive', 'export']) {
    const path = join(dir, name)
    for (const file of readdirSync(path, { recursive: true }).sort()) {
      const full = join(path, file)
      if (statSync(full).isFile()) {
        hash.update(JSON.stringify([name, file])).update(createHash('sha256').update(readFileSync(full)).digest())
      }
    }
  }
  return hash.digest('hex')
}

function altool(action, ipa) {
  const { ASC_KEY_ID: key, ASC_ISSUER_ID: issuer } = process.env
  requireValue(key && /^[A-Z0-9]{10}$/.test(key) &&
    issuer && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(issuer),
  'Provide ASC_KEY_ID and ASC_ISSUER_ID for a configured App Store Connect team key (not its contents).')
  run('altool', action, '-f', ipa, '-t', 'ios', '--apiKey', key, '--apiIssuer', issuer)
}

async function main() {
  const { action, internalOnly, provision, audience } = operation(process.argv.slice(2))
  if (action === 'help') return console.log(usage)
  const config = settings(process.env)
  const { team, bundle, host, version, build } = config
  const dir = join(homedir(), 'Library/Developer/Backpiece-TestFlight', team, bundle, `${version}-${build}`)
  const attempt = join(dir, 'upload-attempt')
  console.log(`Team ${team} · ${bundle} ${version} (${build}) · https://${host}\n${dir}`)
  if (action === 'plan') {
    console.log('xcodebuild', ...archiveArgs(config, join(dir, 'Backpiece.xcarchive')))
    console.log('Default after validate: upload → altool --upload-app (external TestFlight eligible; not a public App Store submission).')
    return console.log('Add --internal-only only for App Store Connect users (cannot join external tester groups). No commands run.')
  }
  requireValue(process.platform === 'darwin' && process.stdin.isTTY && process.stdout.isTTY &&
    !process.env.CI && !process.env.XCS_BOT_ID, 'Use an interactive Mac terminal outside CI.')
  requireValue(existsSync(join(root, project, 'project.pbxproj')), 'Missing integrated Backpiece Xcode project.')
  checkToolchain(internalOnly && action === 'upload')
  requireValue(!existsSync(attempt), 'Upload already attempted. Inspect App Store Connect before any retry.')
  if (action === 'archive') requireValue(!existsSync(dir), 'Build directory already exists. Never overwrite a build.')
  if (action === 'validate') console.log('Validation sends the exported IPA to Apple; it does not distribute or submit for sale.')
  if (action === 'upload') {
    console.log('This script never submits for public App Store release or enables automatic tester email.')
    console.log('In App Store Connect: add the build to an external group only when ready; leave “Automatically notify testers” off until you choose Notify Testers.')
    if (internalOnly) {
      console.log('WARNING: --internal-only marks the build internal-only; Apple documents it cannot be added to external tester groups.')
    } else {
      console.log(`Audience: ${audience} — standard App Store Connect upload (artist friends via external TestFlight).`)
      assertUploadPath(false)
    }
  }
  if (provision) console.log('Provisioning updates may create or modify signing resources in the Apple developer account.')
  const challenge = `${action}${action === 'upload' ? internalOnly ? '-internal-only' : '-external' : ''}${provision ? '-provision' : ''} ${bundle} ${build}`
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    requireValue(await terminal.question(`Type "${challenge}" to proceed: `) === challenge, 'Cancelled.')
  } finally {
    terminal.close()
  }
  process.umask(0o077)
  release({ action, internalOnly, provision, audience }, dir, config, {
    run, altool,
    readPlist: path => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' })),
  })
}

export function release({ action, internalOnly, provision, audience }, dir, config, tools) {
  const archive = join(dir, 'Backpiece.xcarchive')
  const exported = join(dir, 'export')
  const receipt = join(dir, 'validated.sha256')
  const attempt = join(dir, 'upload-attempt')
  const archived = join(dir, 'archived.sha256')
  const signing = provision ? ['-allowProvisioningUpdates'] : []
  function distribute({ upload, internalOnly: internal }) {
    const plist = join(dir, internal ? 'InternalUpload.plist' : 'Export.plist')
    const body = exportOptions(config.team, { upload, internalOnly: internal })
    requireValue(internal === !!internalOnly || !upload, 'Upload plist audience mismatch.')
    if (!internal) requireValue(!body.includes('testFlightInternalTestingOnly'), 'External export must not set testFlightInternalTestingOnly.')
    writeFileSync(plist, body, { flag: 'wx' })
    tools.run('xcodebuild', ...signing, '-exportArchive', '-archivePath', archive,
      '-exportPath', upload && internal ? join(dir, 'internal') : exported, '-exportOptionsPlist', plist)
  }
  requireValue(!process.env.BACKPIECE_RELEASE_API_DIAGNOSTIC,
    'Unset BACKPIECE_RELEASE_API_DIAGNOSTIC before a real Release archive.')
  const hybridEnv = {
    ...process.env,
    BACKPIECE_API_BASE: config.apiBase,
    BACKPIECE_API_HOST: new URL(config.apiBase).hostname,
    BACKPIECE_MOBILE_LOOPBACK: '',
  }
  const guard = tools.assertHybridReady ?? (() => assertLocalReleaseBundle(hybridEnv))
  const archivedWeb = tools.assertArchivedWeb ?? assertArchivedAppContainsWeb
  if (action === 'archive') {
    guard()
    mkdirSync(resolve(dir, '..'), { recursive: true })
    mkdirSync(dir)
    tools.run('xcodebuild', ...signing, ...archiveArgs(config, archive))
    const apps = join(archive, 'Products/Applications')
    const names = readdirSync(apps).filter(name => name.endsWith('.app'))
    requireValue(names.length === 1, 'Expected a single archived application.')
    const appPath = join(apps, names[0])
    const plist = tools.readPlist(join(appPath, 'Info.plist'))
    checkApp(plist, config)
    assertArchivedHybridPlist(plist, config)
    archivedWeb(appPath)
    distribute({ upload: false, internalOnly: false })
    writeFileSync(archived, fingerprint(dir, config), { flag: 'wx' })
    return console.log('Local export complete. Review the signed build before validating.')
  }
  const files = readdirSync(exported).filter(name => name.endsWith('.ipa'))
  requireValue(files.length === 1, 'Expected one exported IPA.')
  const ipa = join(exported, files[0])
  const digest = fingerprint(dir, config)
  requireValue(readFileSync(archived, 'utf8') === digest,
    'Archive, export or configuration changed. Start a fresh build.')
  if (action === 'validate') {
    tools.altool('--validate-app', ipa)
    writeFileSync(receipt, digest)
    writeFileSync(join(dir, 'upload-audience.txt'), audience, { flag: 'wx' })
    return console.log('Validation succeeded. Review warnings before any upload.')
  }
  requireValue(action === 'upload' && existsSync(receipt) && readFileSync(receipt, 'utf8') === digest, 'Validate this build first.')
  const intent = existsSync(join(dir, 'upload-audience.txt')) ? readFileSync(join(dir, 'upload-audience.txt'), 'utf8').trim() : ''
  requireValue(intent === audience, `Upload audience changed since validate (was "${intent}", now "${audience}"). Re-validate.`)
  writeFileSync(attempt, audience, { flag: 'wx' })
  if (internalOnly) {
    assertUploadPath(true)
    distribute({ upload: true, internalOnly: true })
  } else {
    assertUploadPath(false)
    tools.altool('--upload-app', ipa)
  }
  console.log('Upload returned successfully. Check processing, export compliance, and manual external group steps in TestFlight. No App Store submission requested.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}