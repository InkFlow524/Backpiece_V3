/**
 * Browser verification (synthetic only; no physical Apple/Procreate devices):
 * demo artist → protected upload → project material → PNG re-export alpha,
 * finance CSV bridge vs web fallback, bridge cancellation.
 * BASE_URL=http://127.0.0.1:3418 node tests/artwork-pipeline.phone.mjs
 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import sharp from 'sharp'

const base = process.env.BASE_URL || 'http://127.0.0.1:3418'

async function syntheticPNG() {
  const tile = await sharp({
    create: { width: 60, height: 60, channels: 4, background: { r: 255, g: 80, b: 0, alpha: 1 } },
  }).png().toBuffer()
  return sharp({
    create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: tile, left: 70, top: 70 }]).png().toBuffer()
}

async function alphaAt(png, x, y) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return data[(y * info.width + x) * info.channels + (info.channels - 1)]
}

const png = await syntheticPNG()
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })

try {
  const apiHeaders = { 'X-Backpiece': '1', Origin: base, 'Sec-Fetch-Site': 'same-origin' }
  const context = await browser.newContext({ baseURL: base, acceptDownloads: true })
  const page = await context.newPage()
  page.setDefaultTimeout(60000)

  async function sessionArtist() {
    const opened = await context.request.post('/api', { data: { type: 'open' }, headers: apiHeaders })
    assert.ok(opened.ok(), await opened.text())
    const { state } = await opened.json()
    const demo = await context.request.post('/api', {
      data: { type: 'demo', role: 'artist', actor: state.me },
      headers: apiHeaders,
    })
    assert.ok(demo.ok(), await demo.text())
  }

  async function expectArtistUI() {
    await page.goto('/')
    await page.waitForSelector('.account-trigger', { timeout: 90000 })
    await page.locator('.account-trigger').filter({ hasText: 'Ren Ito' }).waitFor()
  }

  await sessionArtist()

  const upload = await context.request.post('/api', {
    headers: apiHeaders,
    multipart: {
      actor: 'artist',
      purpose: 'artwork',
      file: { name: 'synthetic-procreate.png', mimeType: 'image/png', buffer: png },
    },
  })
  assert.ok(upload.ok(), await upload.text())
  const { result } = await upload.json()
  const src = result.src

  const media = await context.request.get(src)
  assert.equal(media.status(), 200)
  const stored = Buffer.from(await media.body())
  assert.equal((await sharp(stored).metadata()).hasAlpha, true)

  const material = await context.request.post('/api', {
    headers: apiHeaders,
    data: {
      type: 'project.material',
      actor: 'artist',
      id: 'sleeve',
      kind: 'revision',
      image: src,
      note: 'Synthetic transparent layer test',
      private: true,
    },
  })
  assert.ok(material.ok(), await material.text())

  await expectArtistUI()
  await page.goto('/#project/sleeve')
  await page.locator('.pj-root').waitFor()
  await page.getByRole('button', { name: 'Images' }).click()
  await page.getByText('Synthetic transparent layer test').waitFor()
  await page.locator('.pj-art button').first().click()
  await page.locator('dialog .pj-zoom').waitFor()

  const imageSrc = await page.locator('dialog .pj-zoom').getAttribute('src')
  const exported = await page.evaluate(async (imageSrc) => {
    const response = await fetch(imageSrc, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Backpiece': '1' },
    })
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image, 0, 0)
    URL.revokeObjectURL(url)
    const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    return [...new Uint8Array(await out.arrayBuffer())]
  }, imageSrc)

  const out = Buffer.from(exported)
  assert.equal(await alphaAt(out, 5, 5), 0, 're-export corner transparent')
  assert.ok((await alphaAt(out, 100, 100)) > 200, 're-export center opaque')

  await page.getByRole('button', { name: 'Close' }).click()
  await page.locator('dialog').waitFor({ state: 'hidden' })

  await page.getByRole('button', { name: 'Add image' }).click()
  const accept = await page.locator('dialog .upload input[type=file]').getAttribute('accept')
  await page.getByRole('button', { name: 'Close' }).click()
  assert.equal(accept, 'image/*', 'native picker assumption: WKWebView maps image/* to Photos/Files/camera')

  // --- Finance: web fallback (no bridge) ---
  await page.goto('/#finance')
  await page.locator('.page-finance').waitFor()
  await page.getByRole('button', { name: 'Reports' }).click()
  const [webCsv] = await Promise.all([
    page.waitForEvent('download', { timeout: 40000 }),
    page.getByRole('button', { name: 'CSV', exact: true }).click(),
  ])
  assert.match(webCsv.suggestedFilename(), /\.csv$/)

  // --- Finance: bridge export + cancellation (fresh page with init script) ---
  const bridgeContext = await browser.newContext({ baseURL: base })
  const bridgePage = await bridgeContext.newPage()
  await bridgePage.addInitScript(() => {
    window.__bridgeCalls = []
    window.__bridgeMode = 'ok'
    window.webkit = {
      messageHandlers: {
        backpiece: {
          postMessage(message) {
            window.__bridgeCalls.push(message)
            if (window.__bridgeMode === 'cancel') return Promise.resolve({ ok: false, cancelled: true })
            return Promise.resolve({ ok: true })
          },
        },
      },
    }
  })
  const opened2 = await bridgeContext.request.post('/api', { data: { type: 'open' }, headers: apiHeaders })
  const { state: st2 } = await opened2.json()
  await bridgeContext.request.post('/api', {
    data: { type: 'demo', role: 'artist', actor: st2.me },
    headers: apiHeaders,
  })
  await bridgePage.goto('/')
  await bridgePage.waitForSelector('.account-trigger')
  await bridgePage.goto('/#finance')
  await bridgePage.locator('.page-finance').waitFor()
  await bridgePage.getByRole('button', { name: 'Reports' }).click()
  await bridgePage.getByRole('button', { name: 'PDF', exact: true }).click()
  await bridgePage.waitForFunction(() => window.__bridgeCalls?.some((c) => c.action === 'previewPDF' || c.action === 'exportFile'))
  const pdfCall = await bridgePage.evaluate(() => window.__bridgeCalls.find((c) => c.action === 'previewPDF' || c.action === 'exportFile'))
  assert.match(pdfCall.name, /\.pdf$/)
  assert.ok(pdfCall.base64?.length > 20)

  await bridgePage.evaluate(() => { window.__bridgeMode = 'cancel' })
  await bridgePage.getByRole('button', { name: 'CSV', exact: true }).click()
  await bridgePage.waitForTimeout(500)
  const cancelled = await bridgePage.evaluate(() => window.__bridgeCalls.at(-1))
  assert.equal(cancelled.action, 'exportFile')
  assert.match(cancelled.name, /\.csv$/)

  console.log('PASS: synthetic PNG E2E, alpha re-export, bridge PDF/CSV, cancel, web CSV fallback')
} finally {
  await browser.close()
}