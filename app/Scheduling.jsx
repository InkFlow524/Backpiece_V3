'use client'
import { useMemo, useState } from 'react'
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  Hourglass,
  HeartPulse,
  Layers3,
} from 'lucide-react'
import { useApp, Empty } from './ui'
import './scheduling.css'
import { BookingDialog } from './scheduling/BookingDialog'
import AvailabilityPanel from './scheduling/AvailabilityPanel'
import AppointmentCard from './scheduling/AppointmentCard'
import { bookable, calendarProjects, person, Segments, useSubmission } from './scheduling/shared'
import { exportCalendar } from './platform.mjs'
import { calendarEntries, prefsFor, weekRange } from './scheduling/prefs'
import { localTime, shift, shiftMonth } from '../lib/scheduling/time.mjs'

export { BookingDialog } from './scheduling/BookingDialog'

const nav = [
  ['projects', 'Projects', Layers3],
  ['schedule', 'Schedule', CalendarDays],
  ['bank', 'Hour Bank', Hourglass],
  ['aftercare', 'Aftercare', HeartPulse],
]

function Nav() {
  const { go, page } = useApp()
  return (
    <nav className="sc-nav" aria-label="Projects">
      {nav.map(([route, label, Icon]) => (
        <button key={route} type="button" className={page === route ? 'sc-selected' : ''} onClick={() => go(route)}>
          <Icon size={16} />
          {label}
        </button>
      ))}
    </nav>
  )
}

function monthGrid(month) {
  const first = new Date(`${month}-01T12:00:00Z`)
  const start = shift(`${month}-01`, -first.getUTCDay())
  const cells = Array.from({ length: 42 }, (_, i) => shift(start, i))
  const label = first.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return { label, cells }
}

function CollectorWaitlist() {
  const { s, me } = useApp()
  const { run, busy, error } = useSubmission()
  const joined = s.scheduling?.waitlist ?? []
  const artists = (s.users ?? []).filter(
    (u) => u.role === 'artist' && !u.unavailable && !joined.some((row) => row.owner === u.id),
  )
  function join(e) {
    e.preventDefault()
    const form = e.currentTarget
    run('schedule.join', Object.fromEntries(new FormData(form)), () => form.reset())
  }
  return (
    <details className="panel">
      <summary>Artist waitlists{joined.length ? ` · ${joined.length}` : ''}</summary>
      <div className="stack">
        {joined.map((row) => (
          <div className="between wrap" key={row.id}>
            <div>
              <strong>{person(s, row.owner)?.name}</strong>
              <p className="muted">{row.text}</p>
            </div>
            <button type="button" className="btn small ghost" disabled={busy}
              onClick={() => run('schedule.leave', { id: row.id })}>Leave waitlist</button>
          </div>
        ))}
        {!artists.length && !joined.length && (
          <p className="muted">No artist waitlists are open right now.</p>
        )}
        {!!artists.length && (
          <form className="stack sc-form" onSubmit={join}>
            <label>Artist
              <select name="artist" required defaultValue="">
                <option value="">Choose an artist</option>
                {artists.map((u) => <option value={u.id} key={u.id}>{u.name} · @{u.handle}</option>)}
              </select>
            </label>
            <label>Availability to share with the artist
              <textarea name="text" maxLength={400} rows={2} required />
            </label>
            <small>Joining doesn’t reserve a time. A confirmed tattoo booking removes you from that artist’s waitlist.</small>
            <button className="btn small" disabled={busy}>Join waitlist</button>
          </form>
        )}
        {error}
      </div>
    </details>
  )
}

function eventsByDay(entries) {
  const map = new Map()
  for (const { day } of entries) {
    map.set(day, (map.get(day) || 0) + 1)
  }
  return map
}

function Calendar({ zone, marker, focus, onFocus, view }) {
  const today = localTime(Date.now(), zone).date
  const month = focus.slice(0, 7)
  const { label, cells } = monthGrid(month)
  function move(delta) {
    onFocus(view === 'month' ? shiftMonth(focus, delta) : shift(focus, delta * (view === 'week' ? 7 : 1)))
  }
  const { start: weekStart } = weekRange(focus)
  const weekDays = Array.from({ length: 7 }, (_, i) => shift(weekStart, i))
  return (
    <section className="panel sc-calendar">
      <div className="between sc-calendar-head">
        <button type="button" className="icon-btn" aria-label="Previous" onClick={() => move(-1)}>
          <ChevronLeft />
        </button>
        <strong>{view === 'month' ? label : focus}</strong>
        <button type="button" className="icon-btn" aria-label="Next" onClick={() => move(1)}>
          <ChevronRight />
        </button>
      </div>
      {view === 'month' && (
        <>
          <div className="sc-weekdays">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>
          <div className="sc-month-grid">
            {cells.map(date => {
              const count = marker.get(date) || 0
              const inMonth = date.startsWith(month)
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={`${date}${count ? ` · ${count} visits` : ''}`}
                  aria-pressed={date === focus}
                  aria-current={date === today ? 'date' : undefined}
                  className={['sc-day', date === today && 'sc-today', date === focus && 'sc-focus', !inMonth && 'sc-out'].filter(Boolean).join(' ')}
                  onClick={() => onFocus(date)}
                >
                  <span>{Number(date.slice(8))}</span>
                  {count > 0 && <i />}
                </button>
              )
            })}
          </div>
        </>
      )}
      {view === 'week' && (
        <div className="sc-week-strip">
          {weekDays.map(date => (
            <button key={date} type="button" aria-label={date} aria-pressed={date === focus}
              className={date === focus ? 'sc-focus' : ''} onClick={() => onFocus(date)}>
              <small>{new Date(`${date}T12:00:00Z`).toLocaleString('en-US', { weekday: 'short', timeZone: 'UTC' })}</small>
              <strong>{date.slice(8)}</strong>
              {(marker.get(date) || 0) > 0 && <i />}
            </button>
          ))}
        </div>
      )}
      {view === 'day' && <p className="muted">Day view lists visits below for {focus}.</p>}
    </section>
  )
}

export default function Scheduling() {
  const { s, me, id, toast } = useApp()
  const studio = me.role === 'studio'
  const artist = me.role === 'artist'
  const projects = useMemo(() => [...calendarProjects(s, me)].sort((a, b) => (b.updated || '').localeCompare(a.updated || '')), [s, me])
  const [projectId, setProjectId] = useState(id || projects.find(bookable)?.id || '')
  const selected = projects.find(p => p.id === projectId && bookable(p)) ?? projects.find(bookable)
  const zone = prefsFor(s.scheduling.settings, artist ? me.id : selected?.artist ?? projects[0]?.artist).zone
  const [history, setHistory] = useState(false)
  const [view, setView] = useState('month')
  const [focus, setFocus] = useState(() => localTime(Date.now(), zone).date)
  const [dialog, setDialog] = useState(null)
  const [panel, setPanel] = useState('calendar')
  const [kindFilter, setKindFilter] = useState('all')
  const prefs = artist ? prefsFor(s.scheduling?.settings, me.id) : null
  const entries = useMemo(
    () => calendarEntries(projects, s.scheduling.settings, { history, view, focus, kindFilter }),
    [projects, s.scheduling.settings, history, view, focus, kindFilter],
  )
  const markers = eventsByDay(entries)
  const exportable = projects.flatMap(p => p.appointments)
  async function download() {
    try {
      await exportCalendar(exportable)
    } catch (error) {
      if (error.name !== 'AbortError') toast('Could not export the calendar. Try adding a single visit.')
    }
  }
  function openBook(project, item, date = focus) {
    setDialog({ project: project || selected, item, date })
  }

  return (
    <div className="sc-root stack">
      {!studio && <Nav />}
      {!artist && !studio && <CollectorWaitlist />}
      <header className="between sc-head wrap">
        <div>
          <h1>Schedule</h1>
          <p className="muted">{artist ? 'Availability, consultations and tattoo sessions.' : studio ? 'Shared studio calendars for artists who opted in.' : 'Your visits in artist time.'}</p>
        </div>
        <div className="row wrap">
          {artist && (
            <Segments
              label="Schedule panels"
              options={[
                ['calendar', 'Calendar'],
                ['settings', 'Hours'],
              ]}
              value={panel}
              change={setPanel}
            />
          )}
          <Segments
            label="Calendar range"
            options={[
              ['day', 'Day'],
              ['week', 'Week'],
              ['month', 'Month'],
            ]}
            value={view}
            change={setView}
          />
        </div>
      </header>
      {artist && panel === 'settings' && prefs ? (
        <AvailabilityPanel key={prefs.revision} prefs={prefs} />
      ) : (
        <>
          <div className="between wrap sc-toolbar">
            <div className="row wrap sc-toolbar-filters">
              <Segments
                label="Timeline"
                options={[
                  ['upcoming', 'Scheduled'],
                  ['history', 'History'],
                ]}
                value={history ? 'history' : 'upcoming'}
                change={v => setHistory(v === 'history')}
              />
              <Segments
                label="Visit type"
                options={[
                  ['all', 'All'],
                  ['tattoo', 'Tattoo'],
                  ['consult', 'Consult'],
                ]}
                value={kindFilter}
                change={setKindFilter}
              />
            </div>
            <div className="row sc-toolbar-actions wrap">
              {exportable.some(a => a.status === 'scheduled') && (
                <button type="button" className="btn ghost small" onClick={download} title="One-time download only. Does not sync or write to external calendars.">
                  <Download size={15} /> Export .ics
                </button>
              )}
              {!studio && projects.some(bookable) && (
                <>
                  <select aria-label="Project to book" value={selected?.id} onChange={e => setProjectId(e.target.value)}>
                    {projects.filter(bookable).map(p => (
                      <option key={p.id} value={p.id}>
                        {[p.title, person(s, me.role === 'collector' ? p.artist : p.collector)?.name].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn primary" onClick={() => openBook()}>
                    <CalendarPlus size={16} /> Book appointment
                  </button>
                </>
              )}
            </div>
          </div>
          <Calendar zone={zone} marker={markers} focus={focus} onFocus={setFocus} view={view} />
          <section className="stack sc-list">
            {entries.length ? (
              entries.map(({ item, project, zone }) => (
                <AppointmentCard key={item.id} item={item} project={project} zone={zone} onBook={openBook} />
              ))
            ) : (
              <Empty title={history ? 'No past appointments' : 'Nothing scheduled'}>
                {!history && !studio && projects.some(bookable) && (
                  <button type="button" className="btn" onClick={() => openBook()}>
                    Book appointment
                  </button>
                )}
              </Empty>
            )}
          </section>
        </>
      )}
      {dialog && (
        <BookingDialog
          project={dialog.project}
          item={dialog.item}
          date={dialog.date}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}