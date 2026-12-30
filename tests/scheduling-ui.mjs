// Run against an isolated local demo, e.g. BASE_URL=http://127.0.0.1:3300 node tests/scheduling-ui.mjs
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { localTime, shift } from '../lib/scheduling/time.mjs'

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3300')
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname))
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const page = await browser.newPage({
  viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'America/Denver',
})
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.setDefaultTimeout(12000)
const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })

async function act(type, fields) {
  const response = await page.request.post(new URL('/api', base).href, {
    headers: { 'X-Backpiece': '1', Origin: base.origin }, data: { type, ...fields }, timeout: 60000,
  })
  const { state, error } = await response.json()
  assert.ok(response.ok(), error)
  assert.equal(state.demo, true)
  return state
}

try {
  const artist = await act('demo', { role: 'artist' })
  const settings = artist.scheduling.settings.artist
  settings.cancelHours = 240
  settings.tattoo.auto = false
  const vacation = shift(localTime(Date.now(), settings.zone).date, 21)
  settings.exceptions = [{ type: 'vacation', from: vacation, to: vacation }]
  await act('schedule.settings', { actor: 'artist', settings })
  const collector = await act('demo', { role: 'collector' })
  const original = collector.projects.find(p => p.id === 'sleeve').appointments.find(a => a.status === 'scheduled')
  await act('schedule.book', {
    actor: 'collector', id: 'sleeve', appointment: original.id, minutes: 90,
    start: new Date(Date.parse(original.start) + 7 * 86400000).toISOString(),
  })
  await page.goto(new URL('/#schedule', base).href, { timeout: 60000 })
  const waitlists = page.locator('details').filter({ hasText: 'Artist waitlists' })
  await waitlists.locator('summary').click()
  await waitlists.locator('select').selectOption('artist')
  await waitlists.locator('textarea').fill('Weekday mornings')
  await button('Join waitlist').click()
  await button('Leave waitlist').waitFor()
  await page.reload()
  await waitlists.locator('summary').click()
  await waitlists.getByText('Weekday mornings').waitFor()
  await button('Leave waitlist').click()
  await button('Leave waitlist').waitFor({ state: 'detached' })
  assert.equal((await act('open')).scheduling.waitlist.length, 0)
  const visits = page.locator('.sc-list')
  await button('Withdraw', visits).waitFor()
  assert.equal(await button('Reschedule', visits).count(), 0)
  await button('Cancel', visits).click()
  await visits.getByRole('alert').filter({ hasText: '240 hours' }).waitFor()
  await button('Withdraw', visits).click()
  await button('Reschedule', visits).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await page.setViewportSize({ width: 820, height: 1180 })
  await act('demo', { role: 'artist' })
  await page.reload()
  await button('Hours').click()
  assert.equal(await waitlists.count(), 0)
  const exceptions = page.locator('.sc-exception')
  await exceptions.first().getByLabel('Type').selectOption('blocked')
  await page.getByLabel('Artist time zone').fill('Pacific/Auckland')
  await button('Add exception').click()
  const nextWeek = shift(localTime(Date.now(), 'Pacific/Auckland').date, 7)
  assert.equal(await exceptions.last().getByLabel('From').inputValue(), nextWeek)
  await button('Save availability').click()
  await page.getByText('Availability saved', { exact: true }).waitFor()
  const saved = (await act('open')).scheduling.settings.artist
  assert.equal(saved.exceptions[0].kind, 'both')
  assert.equal(saved.exceptions[0].type, 'blocked')
  await act('demo', { role: 'studio' })
  await page.reload()
  await visits.locator('.sc-appointment').first().waitFor()
  assert.equal(await waitlists.count(), 0)
  assert.equal(await button('Hours').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: collector waitlist persistence and leave, cancellation feedback, pending move and role controls')
} finally {
  await browser.close()
}
