#!/usr/bin/env node
/**
 * Package the production Next workspace shell for the iOS app bundle (local hybrid).
 * Requires `npm run build` first. Does not replace server routes or share pages.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const distDir = process.env.BACKPIECE_OUTPUT || '.next'
const out = join(root, 'ios/BackpieceWeb')
const apiHost = process.env.BACKPIECE_API_HOST?.trim()

function requireHost(host) {
  const labels = host.split('.')
  if (!host || labels.length < 2 || host.length > 253) throw Error('Set BACKPIECE_API_HOST to the lowercase API hostname only (no scheme).')
  if (['localhost', '127.0.0.1', 'example.com'].some((bad) => host === bad || host.endsWith(`.${bad}`)))
    throw Error('BACKPIECE_API_HOST must be a production API host, not a placeholder.')
}

async function copyTree(src, dest) {
  await cp(src, dest, { recursive: true, force: true })
}

async function injectApiOrigin(htmlPath) {
  let html = await readFile(htmlPath, 'utf8')
  const origin = `https://${apiHost}`
  const tag = `<script>window.__BACKPIECE_API_ORIGIN__=${JSON.stringify(origin)};window.__BACKPIECE_CLIENT__="mobile"</script>`
  if (html.includes('__BACKPIECE_API_ORIGIN__')) return
  html = html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`)
  await writeFile(htmlPath, html)
}

async function main() {
  requireHost(apiHost)
  const nextRoot = join(root, distDir)
  if (!existsSync(join(nextRoot, 'static'))) throw Error(`Missing ${distDir}/static — run npm run build first.`)
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await copyTree(join(root, 'public'), out)
  await mkdir(join(out, '_next'), { recursive: true })
  await copyTree(join(nextRoot, 'static'), join(out, '_next/static'))
  for (const page of ['index', 'privacy', 'support']) {
    const built = join(nextRoot, 'server/app', `${page}.html`)
    if (!existsSync(built)) throw Error(`Missing prerendered ${page}.html`)
    await cp(built, join(out, page === 'index' ? 'index.html' : `${page}.html`))
  }
  for (const file of ['index.html', 'privacy.html', 'support.html']) {
    await injectApiOrigin(join(out, file))
  }
  const stamp = { apiHost, builtAt: new Date().toISOString(), rev: process.env.GITHUB_SHA || 'local' }
  await writeFile(join(out, 'bundle.json'), JSON.stringify(stamp, null, 2))
  console.log(`BackpieceWeb → ${out} (API https://${apiHost})`)
}

main().catch((e) => {
  console.error(e.message || e)
  process.exit(1)
})