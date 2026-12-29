// Local private demo only. Run against a local server with `node tests/touch-workspace.mjs [webkit]`.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const base = process.env.BASE_URL || 'http://localhost:3000'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname))
const browser = process.argv[2] === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({
  isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
  timezoneId: 'America/Denver', reducedMotion: 'reduce',
})
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()}: ${r.url()}`) })
page.setDefaultTimeout(12000)
const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
const tap = (name, parent) => button(name, parent).tap()
const dialog = page.locator('dialog')
const dock = page.locator('.bottom')
const sidebar = page.locator('.sidebar')
const ready = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
async function layout(width, height, name) {
  await page.setViewportSize({ width, height })
  await ready()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(overflow <= 1, `${name} overflows by ${overflow}px at ${width}×${height}`)
  if (process.env.CAPTURE) await page.screenshot({path:`test-results/touch-${name}.png`})
}
async function inView(locator) {
  await ready()
  const visible = await locator.evaluate(el => {
    const {top, bottom, left, right} = el.getBoundingClientRect()
    return top >= visualViewport.offsetTop - 1 && bottom <= visualViewport.offsetTop + visualViewport.height + 1 &&
      left >= -1 && right <= innerWidth + 1 && el.contains(document.elementFromPoint((left + right)/2, (top + bottom)/2))
  })
  assert.ok(visible, `Unreachable: ${locator}`)
}
// Headless browsers have no software keyboard. Simulate WebKit's height + pan
// events separately from real rotation/resize, keeping the layout viewport intact.
async function keyboard(height, offsetTop = 0) {
  await page.evaluate(({height,offsetTop}) => {
    for (const [key,value] of Object.entries({height,offsetTop})) {
      if (height) Object.defineProperty(visualViewport,key,{configurable:true,value})
      else delete visualViewport[key]
    }
    visualViewport.dispatchEvent(new Event('resize'))
  }, {height,offsetTop})
  await ready()
}
async function menuPages(entries) {
  for (const [name, route] of Object.entries(entries)) {
    await tap('Menu',dock)
    await tap(name, dialog)
    await page.locator('.page-' + route).waitFor()
    await page.getByText('Loading…',{exact:true}).waitFor({state:'hidden'})
    const {width,height} = page.viewportSize()
    await layout(width,height,route)
  }
}
try {
  await page.goto(base)
  await page.locator('.artwork').first().waitFor({timeout:60000})
  await page.evaluate(() => document.fonts.ready)
  await layout(320,568,'small')
  await inView(button('Menu',dock))
  await tap('Switch layout')
  await page.locator('.compact .artwork').first().tap()
  await tap('View full-screen artwork')
  await tap('Next photo', dialog)
  await tap('Zoom', dialog)
  await layout(844,390,'landscape-photo')
  await inView(button('Fit',dialog))
  assert.ok(await page.locator('.art-stage').evaluate(el => el.scrollWidth > el.clientWidth))
  await tap('Fit', dialog)
  await tap('Previous photo', dialog)
  await layout(820,1180,'portrait-photo')
  await tap('Close', dialog)
  await tap('Message',page.locator('.detail'))
  const draft = page.getByPlaceholder('Write a message…')
  await draft.fill('Touch workspace check')
  await layout(1180,820,'landscape-inbox')
  await inView(page.locator('.chat-list input'))
  await layout(375,812,'split-thread')
  assert.equal(await draft.inputValue(),'Touch workspace check')
  assert.equal(await page.locator('.chat-list').isVisible(),false)
  await draft.focus()
  await keyboard(436,64)
  await inView(draft)
  await inView(button('Menu',dock))
  await inView(button('All messages'))
  await keyboard(0)
  await layout(667,375,'short-thread')
  await draft.focus()
  await keyboard(192,18)
  await inView(button('Send message'))
  await inView(button('Menu',dock))
  await keyboard(0)
  await tap('Send message')
  await page.locator('.bubble.out').filter({hasText:'Touch workspace check'}).waitFor()
  await tap('All messages')
  await page.locator('.chat-list input').fill('Ren')
  await page.locator('.chatlink').filter({hasText:'Ren Ito'}).first().tap()
  await page.locator('.thread-head .byline').tap()
  await layout(390,844,'artist-profile')
  await tap('Request consultation')
  await page.locator('.pj-consult input[name=title]').fill('Touch consult')
  await page.locator('.pj-consult textarea').fill('Black ink botanical study.')
  await page.locator('.pj-consult input[name=placement]').fill('Forearm')
  const availability = page.locator('input[name=availability]')
  await availability.fill('Weekdays')
  await keyboard(400,45)
  await inView(availability)
  await inView(button('Menu',dock))
  await keyboard(0)
  await layout(1024,768,'tablet-consult')
  await tap('Send request')
  await page.locator('.pj-lead h1').filter({hasText:'Touch consult'}).waitFor()
  await tap('Book consultation')
  await layout(375,812,'booking')
  const details = dialog.locator('textarea')
  await details.fill('Discuss placement')
  await keyboard(410,80)
  await inView(details)
  await inView(button('Close',dialog))
  await keyboard(0)
  await tap('Close',dialog)
  await tap('Images')
  await page.getByRole('heading',{name:'Project images'}).waitFor()
  await menuPages({
    Home:'feed',Discover:'discover',Flash:'flash',Saved:'boards',Studios:'studios',Community:'community',
    Projects:'projects','Hour Bank':'bank',Aftercare:'aftercare',Payments:'payments',Settings:'settings',Calendar:'schedule',
  })
  await tap('Week')
  await page.locator('.sc-week-strip button').nth(3).tap()
  await tap('Month')
  await layout(768,1024,'portrait-calendar')
  await tap('Next')
  await page.locator('.sc-day').nth(14).tap()
  assert.equal(await page.locator('.sc-day').nth(14).getAttribute('aria-pressed'),'true')
  await tap('Projects',sidebar)
  await page.locator('.pj-search').fill('Touch consult')
  await page.locator('.pj-title').filter({hasText:'Touch consult'}).tap()
  await tap('Messages',page.locator('.pj-nav'))
  await page.getByRole('heading',{name:'Project conversation'}).waitFor()
  await layout(320,568,'small-project')
  await page.locator('.demo-pill').tap()
  await dialog.locator('.account-option').filter({hasText:'Artist'}).tap()
  await page.locator('.page-workspace .biz-nav').waitFor()
  await layout(667,375,'landscape-workspace')
  await tap('Clients',page.locator('.biz-nav'))
  await layout(375,812,'clients')
  await menuPages({
    Projects:'projects',Workspace:'workspace','Hour Bank':'bank',Assistant:'assistant',Finance:'finance',
    Payments:'payments',Calendar:'schedule',
  })
  await tap('Hours')
  await tap('Add window')
  await layout(320,568,'hours')
  await tap('Calendar',page.locator('.sc-head'))
  await layout(1024,768,'artist-calendar')
  await tap('Projects',sidebar)
  await page.locator('.pj-search').fill('Touch consult')
  await page.locator('.pj-title').filter({hasText:'Touch consult'}).tap()
  await page.locator('.pj-lead h1').filter({hasText:'Touch consult'}).waitFor()
  await layout(390,844,'artist-request')
  await page.locator('.demo-pill').tap()
  await dialog.locator('.account-option').filter({hasText:'Studio owner'}).tap()
  await page.locator('.page-workspace').waitFor()
  await menuPages({Finance:'finance',Calendar:'schedule',Workspace:'workspace'})
  assert.deepEqual(errors,[])
  console.log(`PASS ${browser.browserType().name()}: touch navigation for three roles, full-screen art, resized threads, send, consultation, booking sheet, calendar, hours, clients, simulated keyboard.`)
} catch (error) {
  console.error(page.url(), errors, (await page.locator('body').innerText()).slice(-800))
  if (process.env.CAPTURE) await page.screenshot({path:'test-results/touch-failure.png'})
  throw error
} finally {
  await browser.close()
}
