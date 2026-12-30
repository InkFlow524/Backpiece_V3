#!/usr/bin/env node
/**
 * Package the production Next workspace shell for the iOS app bundle (local hybrid).
 * Requires `npm run build` first. Does not replace server routes or share pages.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const distDir = process.env.BACKPIECE_OUTPUT || '.next'
const out = join(root, 'ios/BackpieceWeb')
const loopback = process.env.BACKPIECE_MOBILE_LOOPBACK === '1'
const apiOrigin = (process.env.BACKPIECE_API_ORIGIN || '').replace(/\/$/, '')
const apiBase = process.env.BACKPIECE_API_BASE?.trim()
const apiHost = process.env.BACKPIECE_API_HOST?.trim()

function resolveApiOrigin() {
  if (apiOrigin) return apiOrigin
  if (apiBase) {
    const url = new URL(apiBase.includes('://') ? apiBase : `https://${apiBase}`)
    return url.origin.replace(/\/$/, '')
  }
  if (loopback) return 'http://127.0.0.1:3000'
  if (!apiHost) {
    throw Error('Set BACKPIECE_API_BASE (preferred), BACKPIECE_API_ORIGIN, BACKPIECE_MOBILE_LOOPBACK=1, or BACKPIECE_API_HOST for bundle generation.')
  }
  const labels = apiHost.split('.')
  if (!apiHost || labels.length < 2 || apiHost.length > 253) {
    throw Error('Set BACKPIECE_API_HOST to the lowercase API hostname only (no scheme).')
  }
  if (!loopback && ['localhost', '127.0.0.1', 'example.com'].some((bad) => apiHost === bad || apiHost.endsWith(`.${bad}`))) {
    throw Error('BACKPIECE_API_HOST must be a production API host, or set BACKPIECE_MOBILE_LOOPBACK=1.')
  }
  return `https://${apiHost}`
}

async function copyTree(src, dest) {
  await cp(src, dest, { recursive: true, force: true })
}

async function injectApiOrigin(htmlPath, origin) {
  let html = await readFile(htmlPath, 'utf8')
  const web = (process.env.BACKPIECE_WEB_ORIGIN || '').replace(/\/$/, '') || 'backpiece-bundle://localhost'
  const tag = `<script>window.__BACKPIECE_API_ORIGIN__=${JSON.stringify(origin)};window.__BACKPIECE_WEB_ORIGIN__=${JSON.stringify(web)};window.__BACKPIECE_CLIENT__="mobile"</script>`
  if (html.includes('__BACKPIECE_API_ORIGIN__')) return
  html = html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`)
  await writeFile(htmlPath, html)
}

async function walkFiles(dir, acc = []) {
  for (const name of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, name.name)
    if (name.isDirectory()) await walkFiles(path, acc)
    else acc.push(path)
  }
  return acc
}

const RUNTIME_REMOTE = /(?:fetch|import)\(\s*['"]https?:\/\/|(?:src|href)\s*=\s*['"]https?:\/\/|new\s+URL\(\s*['"]https?:\/\//g

/** Root-absolute `/_next` paths are expected; iOS serves them via `backpiece-bundle://localhost`. */
export async function verifyBundledUIPaths(bundleDir) {
  const index = await readFile(join(bundleDir, 'index.html'), 'utf8')
  const issues = []
  if (!index.includes('/_next/static/')) issues.push('index.html missing /_next/static chunk references')
  if (!index.includes('__BACKPIECE_API_ORIGIN__')) issues.push('missing __BACKPIECE_API_ORIGIN__')
  if (/(?:src|href)\s*=\s*['"]\.\/_next\//.test(index)) {
    issues.push('index.html uses relative ./_next paths (use Next defaults + native bundle origin)')
  }
  return issues
}

export async function verifyOfflineBundle(bundleDir, allowedOrigin) {
  const files = await walkFiles(bundleDir)
  const remote = []
  for (const path of files) {
    if (!/\.(html|js|css)$/i.test(path)) continue
    const text = await readFile(path, 'utf8')
    if (/\.html$/i.test(path)) {
      for (const match of text.matchAll(/(?:src|href)\s*=\s*['"](https?:\/\/[^'"]+)['"]/gi)) {
        const url = match[1]
        if (!url.startsWith(allowedOrigin)) remote.push({ path, url })
      }
    }
    if (!/\.js$/i.test(path)) continue
    for (const match of text.matchAll(RUNTIME_REMOTE)) {
      const snippet = match[0]
      const urlMatch = snippet.match(/https?:\/\/[^'")\s]+/)
      const url = urlMatch?.[0]
      if (!url || url.startsWith(allowedOrigin)) continue
      remote.push({ path, url })
    }
  }
  const index = await readFile(join(bundleDir, 'index.html'), 'utf8')
  if (!index.includes('__BACKPIECE_API_ORIGIN__')) remote.push({ path: 'index.html', url: 'missing-__BACKPIECE_API_ORIGIN__' })
  return remote
}

async function main() {
  const origin = resolveApiOrigin()
  const nextRoot = join(root, distDir)
  if (!existsSync(join(nextRoot, 'static'))) throw Error(`Missing ${distDir}/static — run npm run build first.`)
  const readmePath = join(out, 'README.md')
  const readme = existsSync(readmePath) ? await readFile(readmePath, 'utf8') : ''
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  if (readme) await writeFile(readmePath, readme)
  await copyTree(join(root, 'public'), out)
  await mkdir(join(out, '_next'), { recursive: true })
  await copyTree(join(nextRoot, 'static'), join(out, '_next/static'))
  for (const page of ['index', 'privacy', 'support']) {
    const built = join(nextRoot, 'server/app', `${page}.html`)
    if (!existsSync(built)) throw Error(`Missing prerendered ${page}.html`)
    await cp(built, join(out, page === 'index' ? 'index.html' : `${page}.html`))
  }
  for (const file of ['index.html', 'privacy.html', 'support.html']) {
    await injectApiOrigin(join(out, file), origin)
  }
  const remote = await verifyOfflineBundle(out, origin)
  if (remote.length) {
    const sample = remote.slice(0, 5).map((r) => `${r.url} in ${r.path}`).join('\n')
    throw Error(`Bundle still references remote URLs (offline cold start would fetch network):\n${sample}`)
  }
  const layout = await verifyBundledUIPaths(out)
  if (layout.length) throw Error(layout.join('\n'))
  const stamp = {
    apiOrigin: origin,
    uiOrigin: 'backpiece-bundle://localhost/',
    builtAt: new Date().toISOString(),
    rev: process.env.GITHUB_SHA || 'local',
  }
  await writeFile(join(out, 'bundle.json'), JSON.stringify(stamp, null, 2))
  console.log(`BackpieceWeb → ${out} (API ${origin})`)
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  main().catch((e) => {
    console.error(e.message || e)
    process.exit(1)
  })
}