/**
 * Fail closed before Release archive when the local hybrid interface tree is missing,
 * loopback API is configured for shipping builds, or the Xcode project omits BackpieceWeb.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const webRoot = join(root, 'ios/BackpieceWeb')
const pbx = join(root, 'ios/Backpiece.xcodeproj/project.pbxproj')

// URL.hostname canonicalizes numeric IPv4 and brackets IPv6 literals.
const LOOPBACK = /^(?:(?:.*\.)?localhost|loopback\.debug|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\]|\[::ffff:7f\w\w:\w+\])\.?$/i

/** Hostnames used in unit tests or docs — never valid for a real Release archive. */
const DIAGNOSTIC_API_HOSTS = new Set([
  'api.backpiece.app',
  'app.backpiece.app',
  'backpiece.app',
  'local.backpiece.app',
  'loopback.debug',
  'fixture.backpiece.com',
])

export function requireValue(condition, message) {
  if (!condition) throw Error(message)
}

function apiHostLooksDiagnostic(hostname) {
  const host = hostname.toLowerCase()
  if (DIAGNOSTIC_API_HOSTS.has(host)) return true
  if (LOOPBACK.test(host)) return true
  const labels = host.split('.')
  const suffix = labels.at(-1)
  const suffix2 = labels.length >= 2 ? labels.slice(-2).join('.') : ''
  if (['example', 'invalid', 'test', 'localhost', 'local', 'internal', 'onion'].includes(suffix)) return true
  if (['example.com', 'example.org', 'example.net'].includes(suffix2)) return true
  if (labels.some(label => label === 'fixture')) return true
  return false
}

/** Release archives require an explicit HTTPS API base URL — never infer from marketing host or bundle id. */
export function parseExplicitReleaseApiBase(env = process.env) {
  const base = env.BACKPIECE_API_BASE?.trim()
  requireValue(base, 'Set BACKPIECE_API_BASE to the verified HTTPS API origin (required at Release archive; not BACKPIECE_HOST or bundle id).')
  requireValue(/^https:\/\//i.test(base), 'BACKPIECE_API_BASE must use https://.')
  let url
  try {
    url = new URL(base)
  } catch {
    throw Error('BACKPIECE_API_BASE must be a valid HTTPS URL.')
  }
  requireValue(
    !env.BACKPIECE_API_HOST?.trim() || env.BACKPIECE_API_HOST.trim() === url.hostname,
    'BACKPIECE_API_HOST must be empty or match the hostname in BACKPIECE_API_BASE — do not reuse BACKPIECE_HOST or a guessed API host.',
  )
  requireValue(url.pathname === '/' || url.pathname === '', 'BACKPIECE_API_BASE must be an origin only (no path).')
  requireValue(!url.username && !url.password && !url.search && !url.hash, 'BACKPIECE_API_BASE must be an origin only.')
  const origin = url.origin
  requireValue(
    !LOOPBACK.test(url.hostname),
    `Refusing Release with loopback API (${origin}).`,
  )
  requireValue(
    env.BACKPIECE_MOBILE_LOOPBACK !== '1',
    'Unset BACKPIECE_MOBILE_LOOPBACK for Release archive.',
  )
  if (!env.BACKPIECE_RELEASE_API_DIAGNOSTIC && apiHostLooksDiagnostic(url.hostname)) {
    throw Error(
      `BACKPIECE_API_BASE host (${url.hostname}) is a sample or diagnostic default, not a verified production API. Set a operator-verified API origin.`,
    )
  }
  if (env.BACKPIECE_HOST?.trim() && env.BACKPIECE_HOST.trim() === url.hostname) {
    throw Error(
      'BACKPIECE_HOST is for marketing / App Store Connect URLs only. API traffic must use a separate verified BACKPIECE_API_BASE — do not point the app at the public web hostname.',
    )
  }
  return origin.replace(/\/$/, '')
}

function directorySize(path) {
  let bytes = 0
  for (const name of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, name.name)
    if (name.isDirectory()) bytes += directorySize(full)
    else bytes += statSync(full).size
  }
  return bytes
}

/** Tree produced by npm run mobile:bundle, before or after Xcode copies it. */
export function assertSourceBackpieceWeb({ minBytes = 500_000, folder = webRoot } = {}) {
  const index = join(folder, 'index.html')
  const staticDir = join(folder, '_next/static')
  requireValue(existsSync(index), 'Missing ios/BackpieceWeb/index.html — run npm run build && npm run mobile:bundle.')
  requireValue(existsSync(staticDir), 'Missing ios/BackpieceWeb/_next/static — bundle is incomplete.')
  const chunks = join(staticDir, 'chunks')
  requireValue(existsSync(chunks) && readdirSync(chunks, { withFileTypes: true })
    .some(entry => entry.isFile() && entry.name.endsWith('.js')), 'BackpieceWeb has no JS chunks.')
  const bytes = directorySize(folder)
  requireValue(bytes >= minBytes, `BackpieceWeb is only ${bytes} bytes (expected ≥ ${minBytes}). Re-run mobile:bundle.`)
  const manifest = join(folder, 'bundle.json')
  if (existsSync(manifest)) {
    const { apiOrigin } = JSON.parse(readFileSync(manifest, 'utf8'))
    requireValue(typeof apiOrigin === 'string' && apiOrigin, 'bundle.json missing apiOrigin.')
  }
  return { bytes, index }
}

/** @deprecated for Release — use parseExplicitReleaseApiBase. Host-only config is not accepted for archive guards. */
export function parseReleaseApiBase(env = process.env) {
  return parseExplicitReleaseApiBase(env)
}

/** Release archives must ship an explicit verified HTTPS API — no host-only or loopback fallbacks. */
export function assertReleaseApiNotLoopback(env = process.env) {
  parseExplicitReleaseApiBase(env)
}

/** Committed/generated Xcode project must reference BackpieceWeb (XcodeGen embed). */
export function assertXcodeProjectEmbedsWeb(path = pbx) {
  requireValue(existsSync(path), 'Missing ios/Backpiece.xcodeproj/project.pbxproj')
  const text = readFileSync(path, 'utf8')
  const matches = text.match(/BackpieceWeb/g) ?? []
  requireValue(
    matches.length >= 2,
    'Xcode project has no BackpieceWeb resource entries — workspace will not ship in the .app. Regenerate after fixing ios/project.yml embed.',
  )
}

function findWebInApp(appPath) {
  const direct = join(appPath, 'BackpieceWeb', 'index.html')
  if (existsSync(direct)) return join(appPath, 'BackpieceWeb')
  for (const name of readdirSync(appPath)) {
    const candidate = join(appPath, name, 'BackpieceWeb', 'index.html')
    if (existsSync(candidate)) return join(appPath, name, 'BackpieceWeb')
  }
  return null
}

/** Post-archive: .app must contain the bundled interface, not an empty shell. */
export function assertArchivedAppContainsWeb(appPath, { minBytes = 400_000 } = {}) {
  const folder = findWebInApp(appPath)
  requireValue(folder, 'Archived .app does not contain BackpieceWeb — fix Xcode resource embedding before shipping.')
  const index = join(folder, 'index.html')
  requireValue(existsSync(index), 'BackpieceWeb in .app is missing index.html.')
  const staticDir = join(folder, '_next/static/chunks')
  requireValue(existsSync(staticDir) && readdirSync(staticDir).length > 0, 'BackpieceWeb in .app has no JS chunks.')
  const bytes = directorySize(folder)
  requireValue(
    bytes >= minBytes,
    `Embedded BackpieceWeb is only ${bytes} bytes (expected ≥ ${minBytes}). App would show retry placeholders only.`,
  )
  return { bytes, folder }
}

/** Check the actual mobile:bundle entry point as well as its manifest. */
export function assertBundledApiOriginMatches(env = process.env, folder = webRoot) {
  const expected = parseExplicitReleaseApiBase(env)
  const manifest = join(folder, 'bundle.json')
  requireValue(existsSync(manifest), 'Missing ios/BackpieceWeb/bundle.json — run npm run mobile:bundle after npm run build.')
  let bundle
  try {
    bundle = JSON.parse(readFileSync(manifest, 'utf8'))
  } catch {
    throw Error('ios/BackpieceWeb/bundle.json is invalid JSON.')
  }
  const { apiOrigin, uiOrigin } = bundle
  requireValue(uiOrigin === 'backpiece-bundle://localhost/', 'bundle.json must specify the local UI origin.')
  requireValue(typeof apiOrigin === 'string' && apiOrigin.trim(), 'bundle.json missing apiOrigin.')
  requireValue(
    apiOrigin === expected,
    `Bundled API origin (${apiOrigin}) does not match configured release API (${expected}). Re-run mobile:bundle with that API base.`,
  )
  const index = readFileSync(join(folder, 'index.html'), 'utf8')
  requireValue(index.includes(`window.__BACKPIECE_API_ORIGIN__=${JSON.stringify(expected)};`),
    'BackpieceWeb/index.html does not match the Release API. Re-run mobile:bundle.')
  return expected
}

export function assertReleaseHybridReady(env = process.env, folder = webRoot) {
  assertSourceBackpieceWeb({ folder })
  assertXcodeProjectEmbedsWeb()
  return assertBundledApiOriginMatches(env, folder)
}