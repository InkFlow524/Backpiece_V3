import { day, instants, localTime, shift } from '../scheduling/time.mjs'
import { businessZone } from './expenses.mjs'
import { check } from './money.mjs'

export function financePeriod(period, { now = Date.now(), timeZone = businessZone, from, to } = {}) {
  const midnight = (date) => new Date(instants(date, '00:00', timeZone)[0]).toISOString()
  if (period === 'custom') {
    const start = Date.parse(from)
    const end = Date.parse(to)
    check(start < end, 'Choose a valid date range.')
    const first = new Date(start).toISOString()
    const last = new Date(end).toISOString()
    const startDate = localTime(start, timeZone).date
    const endDate = localTime(end, timeZone).date
    const wholeDays = first === midnight(startDate) && last === midnight(endDate)
    const days = (Date.parse(endDate) - Date.parse(startDate)) / day
    return {
      from: first, to: last,
      previous: {
        from: wholeDays ? midnight(shift(startDate, -days)) : new Date(start - (end - start)).toISOString(),
        to: first,
      },
    }
  }
  const today = localTime(now, timeZone).date
  const date = new Date(today)
  // Shift civil dates first so local reporting boundaries stay at midnight
  // across daylight-saving changes and months of unequal length.
  const boundary = (offset) => {
    if (period === 'day') return midnight(shift(today, offset))
    if (period === 'week') return midnight(shift(today, offset * 7 - (date.getUTCDay() + 6) % 7))
    const span = { month: 1, quarter: 3, year: 12 }[period]
    check(Number.isInteger(span), 'Choose a reporting period.')
    const month = (Math.floor(date.getUTCMonth() / span) + offset) * span
    return midnight(new Date(Date.UTC(date.getUTCFullYear(), month, 1)).toISOString().slice(0, 10))
  }
  const first = boundary(0)
  return { from: first, to: boundary(1), previous: { from: boundary(-1), to: first } }
}
