import { localTime, shift, weekdayIndex } from '../../lib/scheduling/time.mjs'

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

export function weekRange(focus) {
  const start = shift(focus, -weekdayIndex(focus))
  return { start, end: shift(start, 6) }
}

// Calendar labels, range filters and visit cards all use the same artist-local day.
export function calendarEntries(projects, settings, { focus, view, history, kindFilter }) {
  const rows = []
  const week = view === 'week' && weekRange(focus)
  for (const project of projects) {
    const zone = prefsFor(settings, project.artist).zone
    for (const item of project.appointments) {
      const reserved = ['scheduled', 'pending'].includes(item.status)
      if (history ? reserved : !reserved) continue
      if (kindFilter !== 'all' && (item.kind || 'tattoo') !== kindFilter) continue
      const day = localTime(item.start, zone).date
      if (view === 'day' && day !== focus) continue
      if (week && (day < week.start || day > week.end)) continue
      rows.push({ item, project, zone, day })
    }
  }
  return rows.sort((a, b) => (history ? -1 : 1) * (Date.parse(a.item.start) - Date.parse(b.item.start)))
}