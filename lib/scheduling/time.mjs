// Civil dates are independent of the browser and server time zones.
const clocks = new Map()
export const minute = 60000
export const day = 1440 * minute

export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

export function shift(date, days) {
  return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10)
}

// The date is already local to the artist. Converting UTC noon to their
// zone again would advance the weekday for artists at UTC+12 and beyond.
export function weekdayIndex(date) {
  return new Date(date).getUTCDay()
}

export function shiftMonth(date, delta) {
  const target = new Date(date)
  const selected = target.getUTCDate()
  target.setUTCMonth(target.getUTCMonth() + delta + 1, 0)
  target.setUTCDate(Math.min(selected, target.getUTCDate()))
  return target.toISOString().slice(0, 10)
}

export function clock(value) {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

export function minutesOf(value) {
  if (value === '24:00') return 1440
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}

export function localTime(instant, zone) {
  if (!clocks.has(zone)) {
    if (typeof zone !== 'string' || !zone || zone.length > 80 || /^[+-]/.test(zone))
      throw Error('Choose a valid time zone.')
    try {
      clocks.set(zone, new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }))
    } catch {
      throw Error('Choose a valid time zone.')
    }
  }
  const parts = clocks.get(zone).formatToParts(new Date(instant))
  const {year, month, day, hour, minute} = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` }
}

// Try offsets on both sides of a transition, then round-trip each candidate.
// A spring gap has no candidates; both instants of a fall fold are selectable.
export function instants(date, time, zone) {
  if (!validDate(date) || !(minutesOf(time) < 1440)) return []
  const civil = Date.parse(`${date}T${time}:00Z`)
  const offsets = new Set()
  for (const probe of [civil - day, civil, civil + day]) {
    const wall = localTime(probe, zone)
    offsets.add(Date.parse(`${wall.date}T${wall.time}:00Z`) - probe)
  }
  return [...offsets].map(offset => civil - offset).filter(instant => {
    const wall = localTime(instant, zone)
    return wall.date === date && wall.time === time
  }).sort((a,b) => a-b)
}
