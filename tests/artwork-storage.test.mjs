import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { handle } from '../lib/session.mjs'
import { getMedia } from '../lib/session.mjs'
import { transaction } from '../lib/db.mjs'

async function transparentPNG() {
  const tile = await sharp({
    create: { width: 80, height: 80, channels: 4, background: { r: 0, g: 128, b: 255, alpha: 1 } },
  }).png().toBuffer()
  return sharp({
    create: { width: 256, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: tile, left: 88, top: 88 }]).png().toBuffer()
}

function req(cookie) {
  return {
    cookies: { get: (name) => (name === 'bp_demo' && cookie ? { value: cookie } : null) },
    headers: new Headers(),
  }
}

test('artwork upload stores lossless WebP with alpha via demo artist session', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'bp-artwork-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const saved = { ...process.env }
  Object.assign(process.env, { DATABASE_URL: '', BACKPIECE_DB: dir, CURSOR_APP_ID: '' })
  try {
    const opened = await handle(req(), { type: 'open' })
    await handle(req(opened.cookies.bp_demo), { type: 'demo', role: 'artist', actor: opened.state.me })
    const png = await transparentPNG()
    const file = new File([png], 'synthetic-procreate.png', { type: 'image/png' })
    const { result } = await handle(req(opened.cookies.bp_demo), {
      type: 'upload',
      actor: 'artist',
      purpose: 'artwork',
    }, file)
    assert.match(result.src, /^\/api\/media\/[\da-f-]{36}$/)
    const id = result.src.split('/').pop()
    const bytes = await getMedia(req(opened.cookies.bp_demo), id)
    assert.ok(bytes?.length)
    const meta = await sharp(bytes).metadata()
    assert.equal(meta.format, 'webp')
    assert.equal(meta.hasAlpha, true)
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const corner = data[info.channels - 1]
    const center = data[(128 * info.width + 128) * info.channels + (info.channels - 1)]
    assert.equal(corner, 0, 'transparent corner alpha')
    assert.ok(center > 200, 'opaque region alpha')
    const roundTrip = await sharp(bytes).png().toBuffer()
    const rt = await sharp(roundTrip).raw().toBuffer({ resolveWithObject: true })
    const rtCorner = rt.data[rt.info.channels - 1]
    assert.equal(rtCorner, 0, 'PNG round-trip keeps transparency')
    const db = globalThis.backpieceLocal
    if (db?.close) await db.close()
    globalThis.backpieceLocal = undefined
  } finally {
    process.env = saved
  }
})