import { canManageAppointments } from './business.mjs'
import { notify, now, text, uid } from './common.mjs'
import { assertContact } from './privacy.mjs'
import { projectFinance } from './finance/ledger.mjs'
import { toCents } from './finance/money.mjs'
import { clock, day, instants, localTime, minute, shift, validDate } from './scheduling/time.mjs'
import {
  checkHours, ensure, integer, occupied, readSettings, services, settingsFor, workingHours,
} from './scheduling/rules.mjs'

const reserved = item => ['scheduled', 'pending'].includes(item.status)
const live = project => ['requested', 'accepted', 'active'].includes(project.status)
const sameClient = (project, me) => me.role === 'collector' && project.collector === me.id
const horizon = 730 * day

function authorized(s, me, project) {
  return sameClient(project, me) ||
    (canManageAppointments(s, me, project.artist) && (me.role !== 'studio' || project.status === 'active'))
}

// Only the artist needs the weekly schedule and private absence dates.
// Collectors find bookable times through the openings action, not a copy
// of the artist's other projects or a named absence/busy feed.
export function viewScheduling(s, me) {
  const artists = new Set()
  if (me.role === 'artist') artists.add(me.id)
  const projects = []
  for (const p of s.projects) {
    if (!authorized(s, me, p)) continue
    artists.add(p.artist)
    if (me.role === 'studio') {
      projects.push({
        id: p.id, artist: p.artist, collector: p.collector, status: p.status,
        appointments: p.appointments.filter(reserved).map(({id,start,minutes,kind,status,location,series,index,count,replaces}) =>
          ({id,start,minutes,kind,status,location,series,index,count,replaces})),
      })
    }
  }
  const settings = Object.fromEntries([...artists].map(id => {
    const prefs = settingsFor(s, id)
    const {zone, tattoo, consult, cancelHours, moveHours} = prefs
    return [id, me.id === id ? prefs : {zone, tattoo, consult, cancelHours, moveHours}]
  }))
  const waitlist = (s.waitlist ?? []).filter(row =>
    me.role === 'artist' ? row.owner === me.id : sameClient({collector: row.client}, me) && row.joinedBy === me.id)
  return { scheduling: { settings, projects, waitlist } }
}

function waitlistAction(s, me, a) {
  const list = s.waitlist ?? []
  if (a.type === 'schedule.leave') {
    const index = list.findIndex(r => r.id === a.id &&
      (r.owner === me.id || (r.client === me.id && r.joinedBy === me.id)))
    ensure(index >= 0, 'This waitlist entry is unavailable.')
    list.splice(index, 1)
    return { message: 'Removed from waitlist' }
  }
  ensure(me.role === 'collector', 'Only collectors can join a waitlist.')
  ensure(s.users.some(u => u.id === a.artist && u.role === 'artist'), 'Choose an artist.')
  assertContact(s, me.id, a.artist)
  ensure(!list.some(r => r.owner === a.artist && r.client === me.id), 'You’re already on this artist’s waitlist.')
  const entry = {
    id: uid(), owner: a.artist, client: me.id, joinedBy: me.id, created: now(), text: text(a.text, 400),
  }
  list.push(entry)
  s.waitlist = list
  return {message:'Joined waitlist', id:entry.id}
}

function checkNotice(me, settings, item, moving) {
  if (me.role !== 'collector' || item.status === 'pending') return
  const hours = moving ? settings.moveHours : settings.cancelHours
  ensure(Date.parse(item.start) - Date.now() >= hours * 60 * minute,
    hours ? `This artist requires ${hours} hours’ notice to ${moving ? 'reschedule' : 'cancel'}. Contact the artist.`
      : 'This appointment has already started. Contact the artist.')
}

export function checkProjectClosure(s, me, p, type) {
  if (type === 'project.complete')
    ensure(!p.appointments.some(a => a.status === 'pending'), 'Resolve pending calendar requests before completing this project.')
  if (type === 'project.cancel')
    for (const item of p.appointments.filter(reserved)) checkNotice(me, settingsFor(s,p.artist), item, false)
}

function checkService(p, kind) {
  ensure(services.includes(kind), 'Choose a consultation or tattoo appointment.')
  ensure(live(p) && (kind === 'consult' || p.status === 'active'),
    'This project is not active. Accept the proposal and pay any required deposit before booking tattoo time.')
  if (kind === 'tattoo' && (p.deposit || p.depositCents)) {
    // Aggregate paid includes prepaid hours, which can mask a refunded
    // deposit. Preserve the old gate for records without a deposit ledger.
    const covered = p.ledger?.some(row => row.kind === 'deposit')
      ? projectFinance(p).depositDueCents === 0
      : toCents(p.paid ?? 0) >= (p.depositCents ?? toCents(p.deposit))
    ensure(covered, 'Pay the project deposit before booking tattoo time.')
  }
}

function busyIntervals(s, p, prefs, ignore) {
  const intervals = []
  for (const other of s.projects) {
    if (p.artist !== other.artist && p.collector !== other.collector) continue
    const rules = p.artist === other.artist ? prefs : settingsFor(s,other.artist)
    for (const item of other.appointments)
      if (item !== ignore && reserved(item)) intervals.push(occupied(rules,item))
  }
  return intervals
}

function checkSlot(prefs, item, busy) {
  const start = Date.parse(item.start)
  ensure(start > Date.now() && start < Date.now() + horizon, 'Choose a future appointment within two years.')
  const location = checkHours(prefs,item)
  const [from,to] = occupied(prefs,item)
  ensure(!busy.some(([left,right]) => from < right && left < to),
    'That time overlaps another booking, request or buffer. Choose a different time.')
  return location
}

function saveSettings(s, me, input) {
  ensure(me.role === 'artist', 'Only artists can change their availability.')
  const prefs = readSettings(input, settingsFor(s,me.id))
  for (const p of s.projects) {
    if (p.artist !== me.id) continue
    for (const item of p.appointments) {
      if (!reserved(item) || Date.parse(item.start) <= Date.now()) continue
      try {
        const location = checkSlot(prefs,item,busyIntervals(s,p,prefs,item))
        ensure(location === (item.location || ''), 'This changes the booking location.')
      } catch (e) {
        const {date,time} = localTime(item.start,prefs.zone)
        throw Error(`Existing booking on ${date} at ${time}: ${e.message} Move it first or adjust your hours.`)
      }
    }
  }
  s.scheduling ??= {}
  s.scheduling[me.id] = prefs
  return {message:'Availability saved'}
}

function openings(date, minutes, prefs, kind, busy) {
  ensure(validDate(date) && date >= localTime(Date.now(),prefs.zone).date &&
    date <= localTime(Date.now()+horizon,prefs.zone).date, 'Choose a date within the next two years.')
  const slots = []
  for (const row of workingHours(prefs,date,kind)) {
    // Only the start needs to fall in this window. Check the full elapsed
    // interval (including buffers) in real time across folds and midnight.
    for (let at = row.from + prefs[kind].before % 30; at < row.to; at += 30) {
      for (const stamp of instants(date, clock(at), prefs.zone)) {
        const start = new Date(stamp).toISOString()
        if (slots.some(slot => slot.start === start)) continue
        try {
          const location = checkSlot(prefs,{start, minutes, kind},busy)
          slots.push({start,location})
        } catch {
          // Unavailable slots are omitted; never return another client's details.
        }
      }
    }
  }
  return {slots:slots.sort((a,b)=>a.start.localeCompare(b.start))}
}

function report(s, me, p, title, note = '', fields = {}) {
  p.updated = now()
  p.timeline.push({ id: uid(), author: me.id, title, note, created:p.updated })
  for (const to of [p.artist, p.collector]) {
    if (to !== me.id) notify(s,to,`${p.title} · ${title}`, 'schedule')
  }
  return {id:p.id,message:title,...fields}
}

function release(item, reason, replacement) {
  Object.assign(item,{status:'cancelled',reason})
  if (replacement) item.replacement = replacement.id
}

function removeJoined(s,p) {
  const list = s.waitlist ?? []
  const index = list.findIndex(row => row.owner === p.artist && row.client === p.collector && row.joinedBy === p.collector)
  if (index >= 0) list.splice(index,1)
}

function book(s, me, p, a, prefs, old) {
  const kind = a.kind ?? old?.kind ?? 'tattoo'
  checkService(p,kind)
  ensure(!old || kind === (old.kind || 'tattoo'), 'Reschedule the same appointment type.')
  if (old) {
    checkNotice(me,prefs,old,true)
    ensure(old.status === 'scheduled', 'Only scheduled visits can be rescheduled. Withdraw pending requests first.')
    ensure(!p.appointments.some(item => item.replaces === old.id && item.status === 'pending'),
      'Resolve the existing reschedule request first.')
  }
  const rule = prefs[kind]
  const minutes = integer(a.minutes,rule.min,rule.max,'appointment minutes')
  const pending = me.role === 'collector' && !rule.auto
  // Hold the original booking until a move is approved. A pending move
  // reserves a distinct slot and cannot displace another appointment.
  const busy = busyIntervals(s,p,prefs,pending ? null : old)
  if (a.type === 'schedule.openings') return openings(a.date,minutes,prefs,kind,busy)
  const note = text(a.note,500,true)
  const count = integer(a.repeat ?? 1,1,old ? 1 : 12,'number of appointments')
  const interval = integer(a.interval ?? 1,1,12,'weeks between appointments')
  ensure(typeof a.start === 'string' && validDate(a.start.slice(0,10)) &&
    /T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(a.start.slice(10)) &&
    Number.isFinite(Date.parse(a.start)), 'Choose a valid future time with a time zone.')
  const stamp = Date.parse(a.start)
  const wall = localTime(stamp,prefs.zone)
  const series = count > 1 ? uid() : old?.series
  const planned = []
  const before = p.appointments.length
  for (let i = 0; i < count; i++) {
    try {
      const date = shift(wall.date, i * interval * 7)
      const time = i ? instants(date,wall.time,prefs.zone)[0] : stamp
      ensure(time !== undefined, `${wall.time} does not exist on ${date} after the clock change.`)
      const item = {
        id: uid(), start: new Date(time).toISOString(), minutes, kind, note,
        status: pending ? 'pending' : 'scheduled', zone:prefs.zone,
      }
      if (series) Object.assign(item,{series, index:old?.index ?? i + 1, count:old?.count ?? count})
      if (old) item.replaces = old.id
      const location = checkSlot(prefs,item,busy)
      if (location) item.location = location
      busy.push(occupied(prefs,item))
      planned.push(item)
    } catch (e) {
      ensure(p.appointments.length === before, 'No visits were booked.')
      if (count > 1) throw Error(`Visit ${i + 1} of ${count}: ${e.message} No visits were booked.`)
      throw e
    }
  }
  // No mutation until every visit in the series has passed every rule.
  if (old && !pending) release(old,'Rescheduled',planned[0])
  p.appointments.push(...planned)
  if (!pending && kind === 'tattoo') removeJoined(s,p)
  const title = pending ? (old ? 'Reschedule requested' : 'Appointment requested') :
    old ? 'Appointment rescheduled' : count > 1 ? `${count} appointments booked` : 'Appointment booked'
  return report(s,me,p,title,note,{appointment:planned[0].id,status:planned[0].status})
}

export function actScheduling(s, me, a) {
  if (a.type === 'schedule.settings') return saveSettings(s,me,a.settings)
  if (['schedule.join','schedule.leave'].includes(a.type)) return waitlistAction(s,me,a)
  const p = s.projects.find(p => p.id === a.id)
  ensure(p && authorized(s,me,p), 'Project unavailable.')
  const prefs = settingsFor(s,p.artist)
  const item = p.appointments.find(item => item.id === a.appointment && reserved(item))
  if (a.appointment) ensure(item,'Choose an existing scheduled appointment or request.')
  if (['project.book','schedule.book','schedule.openings'].includes(a.type)) return book(s,me,p,a,prefs,item)
  ensure(item && live(p), 'Choose an existing scheduled appointment or request.')
  const note = text(a.note,500,true)
  const related = p.appointments.filter(x => x.replaces === item.id && x.status === 'pending')
  if (['project.cancelAppointment','schedule.cancel'].includes(a.type)) {
    checkNotice(me,prefs,item,false)
    const pending = item.status === 'pending'
    release(item,note)
    for (const hold of related) release(hold,'Original appointment cancelled')
    return report(s,me,p,pending ? 'Request withdrawn' : 'Appointment cancelled',note)
  }
  ensure(canManageAppointments(s,me,p.artist),'Only the artist or an authorized studio can do that.')
  if (['schedule.approve','schedule.decline'].includes(a.type)) {
    ensure(item.status === 'pending','This request is already resolved.')
    if (a.type === 'schedule.decline') {
      release(item,note || 'Declined')
      return report(s,me,p,'Appointment declined',note)
    }
    checkService(p,item.kind)
    checkSlot(prefs,item,busyIntervals(s,p,prefs,item))
    if (item.replaces) {
      const original = p.appointments.find(x => x.id === item.replaces && x.status === 'scheduled')
      ensure(original,'The original appointment changed. Decline this request and choose a new time.')
      release(original,'Rescheduled',item)
    }
    item.status = 'scheduled'
    if (item.kind === 'tattoo') removeJoined(s,p)
    return report(s,me,p,'Appointment approved',note)
  }
  ensure(me.role === 'artist' && item.status === 'scheduled','Only the artist can record attendance.')
  ensure(Date.parse(item.start) <= Date.now(), 'Wait until the appointment starts to record attendance.')
  if (a.type === 'schedule.noShow') item.status = 'no-show'
  else if (a.type === 'schedule.finishConsult' && item.kind === 'consult') item.status = 'completed'
  else throw Error('Unknown calendar action.')
  for (const hold of related) release(hold,'Original appointment closed')
  return report(s,me,p,item.status === 'no-show' ? 'No-show recorded' : 'Consultation completed',note)
}
