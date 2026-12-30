import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { PDFDocument } from 'pdf-lib'
import { checkoutSession, financeReport, postTransaction } from '../lib/finance.mjs'
const require = createRequire(import.meta.url)
const { transformSync } = require('next/dist/build/swc')
const modules = new Map()
const styles = [readFileSync('./app/globals.css', 'utf8')]
function code(id, text, base) {
  modules.set(id, '')
  const replaced = text.replace(/require\(["'](.+?)["']\)/g, (whole, path) =>
    `require(${JSON.stringify(collect(path, base))})`)
  modules.set(id, `${JSON.stringify(id)}:function(module,exports,require){${replaced}\n}`)
  return id
}
function collect(path, base) {
  if (path === 'pdf-lib') return 'pdf-lib'
  const file = path.startsWith('.') ? ['', '.js', '.jsx', '/index.jsx'].map((ext) => resolve(base, path + ext))
    .filter((p) => existsSync(p) && /\.\w+$/.test(p))[0] : require.resolve(path)
  if (modules.has(file)) return file
  let text = readFileSync(file, 'utf8')
  if (file.endsWith('.css')) {
    styles.push(text)
    text = ''
  } else if (/\.(mjs|jsx|js)$/.test(file) && !file.includes('node_modules')) {
    text = transformSync(text, {jsc:{target:'es2022',parser:{syntax:'ecmascript',jsx:true},transform:{react:{runtime:'automatic'}}},module:{type:'commonjs'}}).code
  }
  return code(file, text, dirname(file))
}
const me = { id: 'artist', role: 'artist', name: 'Jamie' }
const p = {
  id: 'p', artist: 'artist', collector: 'collector', title: 'Private tattoo',
  created: '2026-01-01T12:00:00.000Z', status: 'active', price: 2000, rate: 125, deposit: 100,
  sessions: [], ledger: [], appointments: [],
}
const created = new Date().toISOString()
postTransaction(p, { author: me.id, kind: 'deposit', created, amountCents: 10000 })
checkoutSession(p, { id: 's', minutes: 120, created }, { paymentCents: 5000, tipCents: 2500 })
const s = {
  users: [me, { id: 'collector', name: 'Test client' }],
  finance: financeReport({ projects: [p] }, me),
  commercial: { documents: [], expenses: [], categories: [], agreements: [], shares: [], settlements: [] },
}
code('entry', `const React=require('react');const root=require('react-dom/client').createRoot(document.getElementById('root'));const Finance=require('./app/Finance.jsx').default;const {AppContext}=require('./app/ui.jsx');window.show=(me,s)=>root.render(React.createElement(AppContext.Provider,{value:{s,me}},React.createElement(Finance)));`, process.cwd())
const bundle = `const process={env:{NODE_ENV:'production'}};const modules={${[...modules.values()].join(',')}};const cache={'pdf-lib':{exports:PDFLib}};function load(id){const fn=modules[id];if(typeof fn!=='function')throw new Error('missing module '+id);if(!cache[id]){const m={exports:{}};cache[id]=m;fn(m,m.exports,load)}return cache[id].exports}try{load('entry')}catch(e){window.__bundleErr=String(e)}`
const browser = await chromium.launch({ executablePath: '/opt/google/chrome/chrome' })
try {
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    timezoneId: 'Asia/Tokyo',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error))
  for (const font of ['manrope', 'oswald']) {
    const data = readFileSync(join('node_modules/@fontsource-variable', font, 'files', `${font}-latin-wght-normal.woff2`)).toString('base64')
    styles.push(`@font-face{font-family:"${font} Variable";font-weight:200 900;src:url(data:font/woff2;base64,${data})}`)
  }
  await page.route('https://finance.test/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><style>${styles.join('\n')}</style><main><div class="content" id="root"></div></main>`,
  }))
  await page.goto('https://finance.test/')
  await page.addScriptTag({ path: require.resolve('pdf-lib/dist/pdf-lib.min.js') })
  await page.addScriptTag({ content: bundle })
  const bundleErr = await page.evaluate(() => window.__bundleErr)
  assert.ok(!bundleErr, bundleErr || 'bundle failed to load')
  await page.evaluate(([user, state]) => window.show(user, state), [me, s])
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.getByText('Breakdown').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const fit = async () => {
    const geometry = await page.evaluate(() => ({
      w: innerWidth,
      doc: document.body.scrollWidth,
      dialog: document.querySelector('dialog')?.scrollWidth || 0,
    }))
    assert.ok(geometry.doc <= geometry.w + 1 && geometry.dialog <= geometry.w + 1, JSON.stringify(geometry))
  }
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    for (const period of ['Day', 'Week', 'Month', 'Quarter', 'Year']) {
      await click(period)
      await fit()
    }
  }
  await page.setViewportSize({ width: 360, height: 800 })
  await click('Month')
  await click('Previous period')
  await click('Next period')
  await click('Custom')
  await click('Apply dates')
  await page.locator('.fin-highlights > button').first().click()
  await page.getByRole('dialog').getByText('Private tattoo').first().click()
  await fit()
  await click('Close')
  await page.locator('.fin-reserve').click()
  await page.getByLabel('Set aside (%)').fill('20')
  await click('Apply estimate')
  await click('Reports')
  await fit()
  for (const [report, format] of [['profit-loss', 'CSV'], ['profit-loss', 'PDF'], ['transactions', 'CSV'], ['transactions', 'PDF']]) {
    await page.locator('dialog select').selectOption(report)
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }),
      click(format),
    ])
    const blob = Buffer.concat(await (await download.createReadStream()).toArray())
    if (format === 'PDF') assert.ok((await PDFDocument.load(blob)).getPageCount() > 0)
    else assert.ok(blob.toString().includes('Account'))
    await page.getByText(`Prepared`, { exact: false }).waitFor()
  }
  await click('Close')
  for (const tab of ['Transactions', 'Expenses', 'Invoices', 'Studio', 'Overview']) {
    await click(tab)
    await fit()
    if (tab === 'Transactions') {
      await click('Add entry')
      await fit()
      await click('Close')
    }
  }
  await page.evaluate(([user, state]) => window.show(user, state), [{ role: 'studio', id: 'studio', name: 'Studio' }, s])
  await page.getByText('No activity this period').waitFor()
  assert.equal(await page.getByText('Private tattoo').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Mobile layout, drilldown, reserve, downloads, tabs and studio isolation passed')
} finally {
  await browser.close()
}