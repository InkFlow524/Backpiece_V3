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

const LOOPBACK = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1)(:\d+)?$/i

export function requireValue(condition, message) {
  if (!condition) throw Error(message)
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

/** Source tree produced by npm run mobile:bundle (pre-embed). */
export function assertSourceBackpieceWeb({ minBytes = 500_000 } = {}) {
  const index = join(webRoot, 'index.html')
  const staticDir = join(webRoot, '_next/static')
  requireValue(existsSync(index), 'Missing ios/BackpieceWeb/index.html — run npm run build && npm run mobile:bundle.')
  requireValue(existsSync(staticDir), 'Missing ios/BackpieceWeb/_next/static — bundle is incomplete.')
  const chunks = join(staticDir, 'chunks')
  requireValue(existsSync(chunks) && readdirSync(chunks).length > 0, 'BackpieceWeb has no JS chunks.')
  const bytes = directorySize(webRoot)
  requireValue(bytes >= minBytes, `BackpieceWeb is only ${bytes} bytes (expected ≥ ${minBytes}). Re-run mobile:bundle.`)
  const manifest = join(webRoot, 'bundle.json')
  if (existsSync(manifest)) {
    const { apiOrigin } = JSON.parse(readFileSync(manifest, 'utf8'))
    requireValue(typeof apiOrigin === 'string' && apiOrigin, 'bundle.json missing apiOrigin.')
  }
  return { bytes, index }
}

export function parseReleaseApiBase(env = process.env) {
  const base = env.BACKPIECE_API_BASE?.trim()
  if (base) return base.replace(/\/$/, '')
  const host = env.BACKPIECE_API_HOST?.trim()
  if (!host) return ''
  if (host === 'loopback.debug') return 'http://127.0.0.1:3000'
  return `https://${host}`
}

/** Release archives must not ship debug loopback API endpoints. */
export function assertReleaseApiNotLoopback(env = process.env) {
  const origin = parseReleaseApiBase(env)
  requireValue(origin, 'Set BACKPIECE_API_BASE or BACKPIECE_API_HOST for Release.')
  let url
  try {
    url = new URL(origin)
  } catch {
    throw Error('BACKPIECE_API_BASE must be a valid URL.')
  }
  requireValue(
    !LOOPBACK.test(url.hostname) && url.hostname !== 'loopback.debug',
    `Refusing Release with loopback API (${origin}). Use production API in BACKPIECE_API_BASE.`,
  )
  requireValue(
    env.BACKPIECE_MOBILE_LOOPBACK !== '1',
    'Unset BACKPIECE_MOBILE_LOOPBACK for Release archive.',
  )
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

function normalizeApiOrigin(url) {
  if (!url || typeof url !== 'string') return ''
  try {
    const trimmed = url.trim().replace(/\/$/, '')
    return new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`).origin
  } catch {
    return ''
  }
}

/** Committed BackpieceWeb must target the same API origin as the Release archive (no stale loopback embed). */
export function assertBundledApiOriginMatches(env = process.env) {
  const expected = parseReleaseApiBase(env)
  requireValue(expected, 'Set BACKPIECE_API_BASE or BACKPIECE_API_HOST for Release.')
  const manifest = join(webRoot, 'bundle.json')
  requireValue(existsSync(manifest), 'Missing ios/BackpieceWeb/bundle.json — run npm run mobile:bundle after npm run build.')
  let apiOrigin
  try {
    apiOrigin = JSON.parse(readFileSync(manifest, 'utf8')).apiOrigin
  } catch {
    throw Error('ios/BackpieceWeb/bundle.json is invalid JSON.')
  }
  requireValue(typeof apiOrigin === 'string' && apiOrigin.trim(), 'bundle.json missing apiOrigin.')
  requireValue(
    normalizeApiOrigin(apiOrigin) === normalizeApiOrigin(expected),
    `Bundled API origin (${apiOrigin}) does not match configured release API (${expected}). Re-run mobile:bundle with that API base.`,
  )
}

export function assertReleaseHybridReady(env = process.env) {
  assertSourceBackpieceWeb()
  assertReleaseApiNotLoopback(env)
  assertXcodeProjectEmbedsWeb()
  assertBundledApiOriginMatches(env)
}