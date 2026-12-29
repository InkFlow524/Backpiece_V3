import { text } from '../common.mjs'
import { day, localTime, minute, minutesOf, shift, validDate } from './time.mjs'

export function ensure(ok, message) {
  if (!ok) throw Error(message)
}

export function integer(value, min, max, label) {
  const n = typeof value === 'string' && value !== '' ? Number(value) : value
  ensure(Number.isInteger(n) && n >= min && n <= max, `Enter ${label} between ${min} and ${max}.`)
  return n
}

function weekday(date, zone) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(
    new Date(`${date}T12:00:00Z`),
  )
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[label]
}

export const services = ['tattoo', 'consult']
const legacyHours = { start: '00:00', end: '24:00', kind: 'both' }
const defaultService = { min: 15, max: 720, before: 0, after: 0, auto: true }

export function settingsFor(s, artist) {
  // Existing artists have always been able to book at any hour.
  return s.scheduling?.[artist] ?? {
    zone: 'America/Denver', revision: 0, cancelHours: 0, moveHours: 0,
    tattoo: { ...defaultService }, consult: { ...defaultService },
    weekly: Array.from({length: 7}, (_, weekday) => ({weekday, ...legacyHours})), exceptions: [],
  }
}

function windowFields(rule) {
  ensure([...services, 'both'].includes(rule.kind), 'Choose an appointment type.')
  const { start, end, kind } = rule
  ensure(minutesOf(start) < minutesOf(end), 'Enter a valid time range with the end after the start.')
  return { start, end, kind }
}

export function readSettings(input, current) {
  ensure(input && input.revision === current.revision, 'Availability changed. Reopen the editor to see the latest hours.')
  localTime(Date.now(), input.zone)
  const result = {
    revision: current.revision + 1,
    zone: input.zone,
    cancelHours: integer(input.cancelHours, 0, 720, 'cancellation notice in hours'),
    moveHours: integer(input.moveHours, 0, 720, 'rescheduling notice in hours'),
  }
  for (const kind of services) {
    const rule = input[kind]
    ensure(typeof rule?.auto === 'boolean', 'Choose a booking policy.')
    const min = integer(rule.min, 15, 720, 'minimum minutes')
    result[kind] = {
      auto: rule.auto, min, max: integer(rule.max, min, 720, 'maximum minutes'),
      before: integer(rule.before, 0, 180, 'setup minutes'),
      after: integer(rule.after, 0, 180, 'cleanup minutes'),
    }
  }
  ensure(Array.isArray(input.weekly) && input.weekly.length <= 56, 'Use up to 56 weekly hours entries.')
  result.weekly = input.weekly.map(rule => ({
    weekday: integer(rule?.weekday, 0, 6, 'weekday'), ...windowFields(rule),
  }))
  ensure(Array.isArray(input.exceptions) && input.exceptions.length <= 100, 'Use up to 100 calendar exceptions.')
  result.exceptions = input.exceptions.map(rule => {
    const { from, to, type } = rule ?? {}
    ensure(validDate(from) && validDate(to) && to >= from, 'Check the exception dates.')
    ensure(['available', 'guest', 'blocked', 'vacation'].includes(type), 'Choose a calendar exception.')
    if (type === 'vacation') return { from, to, type }
    const fields = windowFields(rule)
    if (type === 'guest') fields.location = text(rule.location, 120)
    return { from, to, type, ...fields }
  })
  return result
}

const applies = (rule, kind) => rule.kind === 'both' || rule.kind === kind
export function workingHours(settings, date, kind) {
  const special = settings.exceptions.filter(r => r.from <= date && date <= r.to)
  if (special.some(r => r.type === 'vacation')) return []
  const blocks = special.filter(r => r.type === 'blocked' && applies(r, kind))
  const overrides = special.filter(r => ['available', 'guest'].includes(r.type) && applies(r, kind))
  const day = weekday(date, settings.zone)
  const windows = overrides.length ? overrides : settings.weekly.filter(r => r.weekday === day && applies(r, kind))
  let rows = windows.map(r => ({ from: minutesOf(r.start), to: minutesOf(r.end), location: r.location || '' }))
  for (const block of blocks) {
    const start = minutesOf(block.start)
    const end = minutesOf(block.end)
    rows = rows.flatMap(r => [
      {...r, to: Math.min(r.to, start)}, {...r, from: Math.max(r.from, end)},
    ]).filter(r => r.from < r.to)
  }
  return rows.sort((a,b) => a.from - b.from)
}

export function occupied(settings, item) {
  const { before, after } = settings[item.kind || 'tattoo']
  const start = Date.parse(item.start)
  return [start - before * minute, start + (item.minutes + after) * minute]
}

// Intervals are half-open. Check setup and cleanup too, including on days
// where the clock jumps, repeats an hour or crosses a calendar boundary.
export function checkHours(settings, item) {
  const { kind = 'tattoo', minutes } = item
  const { min, max } = settings[kind]
  integer(minutes, min, max, `${kind === 'consult' ? 'consultation' : 'tattoo'} minutes`)
  const [start, end] = occupied(settings, item)
  const first = localTime(start, settings.zone)
  const last = localTime(end - 1, settings.zone)
  let location
  const checkDay = (date, from, to) => {
    const window = workingHours(settings, date, kind).find(w =>
      w.from <= from && w.to >= to && (location === undefined || w.location === location))
    ensure(window, `Outside working hours or blocked on ${date} (${settings.zone}). Allow time for setup and cleanup.`)
    location = window.location
  }
  const from = minutesOf(first.time)
  const to = minutesOf(last.time) + 1
  const elapsed = Math.floor((end-1) / minute) - Math.floor(start / minute) + 1
  const dateDiff = (Date.parse(last.date) - Date.parse(first.date)) / day
  if (elapsed !== to - from + dateDiff * 1440) {
    // Only the transition itself needs the slower real-minute walk.
    for (let time = Math.floor(start / minute) * minute; time < end; time += minute) {
      const wall = localTime(time, settings.zone)
      const at = minutesOf(wall.time)
      checkDay(wall.date, at, at+1)
    }
  } else if (dateDiff === 0) {
    checkDay(first.date, from, to)
  } else {
    checkDay(first.date, from, 1440)
    checkDay(shift(first.date, 1), 0, to)
  }
  return location
}
