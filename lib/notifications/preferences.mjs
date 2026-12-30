import { channels, topics } from './catalog.mjs'
import { phoneValid } from './providers.mjs'

export const defaults = {
  channels: { inbox: true, email: false, sms: false, push: false },
  topics: Object.fromEntries(Object.keys(topics).map(name => [name, name !== 'flash'])),
  zone: 'America/Denver', leadHours: 24, healDays: 30, quiet: false, from: '21:00', until: '08:00', phone: '',
}

export function readSettings(input, demo) {
  const flags = (key, allowed) => Object.fromEntries(Object.keys(allowed).map(name => {
    const value = input?.[key]?.[name]
    if (typeof value !== 'boolean') throw Error('Check your notification settings.')
    return [name, value]
  }))
  const choice = { channels: flags('channels', channels), topics: flags('topics', topics) }
  const { zone, leadHours, healDays, quiet, from, until, phone } = input
  if (typeof zone !== 'string' || !/^[\w+/-]{1,64}$/.test(zone)) throw Error('Select a time zone.')
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }) } catch { throw Error('Select a time zone.') }
  if (![1, 2, 4, 12, 24, 48, 72].includes(leadHours) || ![21, 30, 45, 60, 90].includes(healDays))
    throw Error('Choose a reminder interval.')
  if (typeof quiet !== 'boolean' ||
    [from, until].some(v => typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ||
    (quiet && from === until)) throw Error('Choose different start and end times for quiet hours.')
  const number = choice.channels.sms && !demo ? phone : ''
  if (number !== '' && !phoneValid(number)) throw Error('Include a country code and number without spaces.')
  return { ...choice, zone, leadHours, healDays, quiet, from, until, phone: number }
}

// Walk actual instants instead of assuming a 24-hour local day. Handles both
// nonexistent spring-forward end times and repeated fall-back hours.
export function afterQuiet(stamp, { zone, quiet, from, until }) {
  if (!quiet) return stamp
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  let at = stamp
  for (let i = 0; i < 48 * 60; i++) {
    const time = fmt.format(at)
    const muted = from < until ? time >= from && time < until : time >= from || time < until
    if (!muted) return at
    at += 60000 - at % 60000
  }
  return at
}
