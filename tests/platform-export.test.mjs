import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarEvent, calendarFile, googleCalendar } from '../lib/scheduling/export.mjs'

test('calendarEvent uses timezone-aware ISO strings for native bridge', () => {
  const item = {
    id: 'appt-1',
    status: 'scheduled',
    kind: 'tattoo',
    start: '2026-06-15T18:00:00.000Z',
    minutes: 120,
    location: 'Studio',
  }
  const event = calendarEvent(item)
  assert.match(event.start, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  assert.match(event.end, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  assert.equal(event.title, 'Backpiece tattoo session')
  assert.equal(event.location, 'Studio')
  const ics = calendarFile([item])
  assert.match(ics, /BEGIN:VCALENDAR/)
  assert.doesNotMatch(ics, /collector|Alex|Undertow/i)
  assert.match(googleCalendar(item), /calendar\.google\.com/)
})