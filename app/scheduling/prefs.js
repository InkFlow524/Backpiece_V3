// Client-safe defaults mirror lib/scheduling/rules.mjs legacy hours.
const service = { auto: true, min: 15, max: 720, before: 0, after: 0 }
const legacyWeek = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  start: '00:00',
  end: '24:00',
  kind: 'both',
}))

export function prefsFor(settings, artistId) {
  return (
    settings?.[artistId] ?? {
      revision: 0,
      zone: 'America/Denver',
      cancelHours: 0,
      moveHours: 0,
      tattoo: { ...service },
      consult: { ...service },
      weekly: legacyWeek,
      exceptions: [],
    }
  )
}

export function weekdayIndex(date, zone) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(
    new Date(`${date}T12:00:00Z`),
  )
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[label]
}

export function weekRange(focus, zone) {
  const start = shiftDate(focus, -weekdayIndex(focus, zone))
  return { start, end: shiftDate(start, 6) }
}

export function shiftDate(date, days) {
  const base = Date.parse(`${date}T12:00:00Z`)
  return new Date(base + days * 86400000).toISOString().slice(0, 10)
}