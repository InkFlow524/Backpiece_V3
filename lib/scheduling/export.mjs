import { minute } from './time.mjs'

function stamp(instant) {
  return new Date(instant).toISOString().replaceAll(/[-:]/g,'').replace(/\.\d{3}Z$/, 'Z')
}

function escape(value) {
  return value.replaceAll('\\','\\\\').replace(/\r\n?|\n/g,'\\n').replace(/[,;]/g,'\\$&')
}

function fold(line) {
  const encoder = new TextEncoder()
  let result = '', length = 0
  for (const char of line) {
    const size = encoder.encode(char).length
    if (length + size > 75) {
      result += '\r\n '
      length = 1
    }
    result += char
    length += size
  }
  return result
}

// The calendar may be shared. Deliberately leave out project details, names,
// booking notes, messages and financial information; never add attendees.
export function calendarEvent(item) {
  const start = Date.parse(item.start)
  return {
    title: item.kind === 'consult' ? 'Backpiece consultation' : 'Backpiece tattoo session',
    start: new Date(start).toISOString(),
    end: new Date(start + item.minutes * minute).toISOString(),
    ...(item.location && { location: item.location }),
  }
}

export function calendarFile(items) {
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Backpiece//Schedule//EN','CALSCALE:GREGORIAN']
  for (const item of items.filter(item => item.status === 'scheduled')) {
    const { title, start, end, location } = calendarEvent(item)
    lines.push('BEGIN:VEVENT',`UID:${escape(item.id)}@backpiece`, `DTSTAMP:${stamp(Date.now())}`,
      `DTSTART:${stamp(start)}`,`DTEND:${stamp(end)}`,`SUMMARY:${title}`,'CLASS:PRIVATE')
    if (location) lines.push(`LOCATION:${escape(location)}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR','')
  return lines.map(fold).join('\r\n')
}

export function googleCalendar(item) {
  const { title, start, end } = calendarEvent(item)
  const params = new URLSearchParams({ action:'TEMPLATE', text:title, dates:`${stamp(start)}/${stamp(end)}` })
  return `https://calendar.google.com/calendar/render?${params}`
}
