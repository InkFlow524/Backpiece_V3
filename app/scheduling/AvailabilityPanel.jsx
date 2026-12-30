'use client'
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { localTime, shift } from '../../lib/scheduling/time.mjs'
import { useSubmission } from './shared'

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const kinds = [['both', 'All visits'], ['tattoo', 'Tattoo'], ['consult', 'Consultation']]
const exceptionHours = { start: '12:00', end: '14:00', kind: 'both' }
const types = [
  ['available', 'Extra hours'],
  ['guest', 'Guest appearance'],
  ['blocked', 'Blocked time'],
  ['vacation', 'Vacation'],
]

function ServiceFields({ label, value, change }) {
  return (
    <fieldset className="sc-fieldset">
      <legend>{label}</legend>
      <label className="check row">
        <input type="checkbox" checked={value.auto} onChange={e => change({ ...value, auto: e.target.checked })} />
        Auto-confirm bookings
      </label>
      <div className="sc-pair">
        <label>
          Min minutes
          <input type="number" min="15" max="720" value={value.min} onChange={e => change({ ...value, min: Number(e.target.value) })} />
        </label>
        <label>
          Max minutes
          <input type="number" min="15" max="720" value={value.max} onChange={e => change({ ...value, max: Number(e.target.value) })} />
        </label>
      </div>
      <div className="sc-pair">
        <label>
          Setup buffer
          <input type="number" min="0" max="180" value={value.before} onChange={e => change({ ...value, before: Number(e.target.value) })} />
        </label>
        <label>
          Cleanup buffer
          <input type="number" min="0" max="180" value={value.after} onChange={e => change({ ...value, after: Number(e.target.value) })} />
        </label>
      </div>
    </fieldset>
  )
}

export default function AvailabilityPanel({ prefs }) {
  const { run, busy, error } = useSubmission()
  const [draft, setDraft] = useState(() => structuredClone(prefs))
  function save(e) {
    e.preventDefault()
    run('schedule.settings', { settings: draft })
  }
  function weekly(row = { weekday: 1, start: '11:00', end: '18:00', kind: 'both' }) {
    setDraft({ ...draft, weekly: [...draft.weekly, row] })
  }
  function exception() {
    let today
    try {
      today = localTime(Date.now(), draft.zone).date
    } catch {
      // The zone may be incomplete while editing. Save still validates it.
      today = localTime(Date.now(), prefs.zone).date
    }
    const from = shift(today, 7)
    const row = { from, to: from, type: 'blocked', ...exceptionHours }
    setDraft({ ...draft, exceptions: [...draft.exceptions, row] })
  }
  return (
    <form className="stack sc-settings" onSubmit={save}>
      <p className="muted">Your books stay open until you change hours. Saved availability is checked against existing bookings.</p>
      <label>
        Artist time zone
        <input value={draft.zone} onChange={e => setDraft({ ...draft, zone: e.target.value })} list="sc-zones" required />
        <datalist id="sc-zones">
          {['America/Denver', 'America/Los_Angeles', 'America/New_York', 'America/Chicago', 'Europe/London'].map(z => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </label>
      <div className="sc-pair">
        <label>
          Reschedule notice (hours)
          <input type="number" min="0" max="720" value={draft.moveHours} onChange={e => setDraft({ ...draft, moveHours: Number(e.target.value) })} />
        </label>
        <label>
          Cancellation notice (hours)
          <input type="number" min="0" max="720" value={draft.cancelHours} onChange={e => setDraft({ ...draft, cancelHours: Number(e.target.value) })} />
        </label>
      </div>
      <ServiceFields label="Tattoo sessions" value={draft.tattoo} change={tattoo => setDraft({ ...draft, tattoo })} />
      <ServiceFields label="Consultations" value={draft.consult} change={consult => setDraft({ ...draft, consult })} />
      <section className="stack">
        <div className="between">
          <h2>Weekly hours</h2>
          <button type="button" className="btn small ghost" onClick={() => weekly()}>
            <Plus size={14} /> Add window
          </button>
        </div>
        {draft.weekly.map((row, i) => (
          <div key={i} className="panel sc-row">
            <label>
              Day
              <select value={row.weekday} onChange={e => {
                const weekly = draft.weekly.slice()
                weekly[i] = { ...row, weekday: Number(e.target.value) }
                setDraft({ ...draft, weekly })
              }}>
                {days.map((label, weekday) => (
                  <option key={label} value={weekday}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Start
              <input type="time" value={row.start} onChange={e => {
                const weekly = draft.weekly.slice()
                weekly[i] = { ...row, start: e.target.value }
                setDraft({ ...draft, weekly })
              }} />
            </label>
            <label>
              End
              <input type="time" value={row.end === '24:00' ? '23:59' : row.end} onChange={e => {
                const weekly = draft.weekly.slice()
                const end = e.target.value === '23:59' ? '24:00' : e.target.value
                weekly[i] = { ...row, end }
                setDraft({ ...draft, weekly })
              }} />
            </label>
            <label>
              Calendar
              <select value={row.kind} onChange={e => {
                const weekly = draft.weekly.slice()
                weekly[i] = { ...row, kind: e.target.value }
                setDraft({ ...draft, weekly })
              }}>
                {kinds.map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="icon-btn" aria-label="Remove" onClick={() => setDraft({ ...draft, weekly: draft.weekly.filter((_, j) => j !== i) })}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </section>
      <section className="stack">
        <div className="between">
          <h2>Exceptions</h2>
          <button type="button" className="btn small ghost" onClick={() => exception()}>
            <Plus size={14} /> Add exception
          </button>
        </div>
        {draft.exceptions.map((row, i) => (
          <div key={i} className="panel sc-row sc-exception">
            <label>
              From
              <input type="date" value={row.from} onChange={e => {
                const exceptions = draft.exceptions.slice()
                exceptions[i] = { ...row, from: e.target.value }
                setDraft({ ...draft, exceptions })
              }} />
            </label>
            <label>
              To
              <input type="date" value={row.to} onChange={e => {
                const exceptions = draft.exceptions.slice()
                exceptions[i] = { ...row, to: e.target.value }
                setDraft({ ...draft, exceptions })
              }} />
            </label>
            <label>
              Type
              <select value={row.type} onChange={e => {
                const exceptions = draft.exceptions.slice()
                exceptions[i] = { ...exceptionHours, ...row, type: e.target.value }
                setDraft({ ...draft, exceptions })
              }}>
                {types.map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            {row.type !== 'vacation' && (
              <>
                <label>
                  Start
                  <input type="time" value={row.start} onChange={e => {
                    const exceptions = draft.exceptions.slice()
                    exceptions[i] = { ...row, start: e.target.value }
                    setDraft({ ...draft, exceptions })
                  }} />
                </label>
                <label>
                  End
                  <input type="time" value={row.end} onChange={e => {
                    const exceptions = draft.exceptions.slice()
                    exceptions[i] = { ...row, end: e.target.value }
                    setDraft({ ...draft, exceptions })
                  }} />
                </label>
                <label>
                  Calendar
                  <select value={row.kind} onChange={e => {
                    const exceptions = draft.exceptions.slice()
                    exceptions[i] = { ...row, kind: e.target.value }
                    setDraft({ ...draft, exceptions })
                  }}>
                    {kinds.map(([key, title]) => (
                      <option key={key} value={key}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {row.type === 'guest' && (
              <label>
                Location
                <input value={row.location || ''} onChange={e => {
                  const exceptions = draft.exceptions.slice()
                  exceptions[i] = { ...row, location: e.target.value }
                  setDraft({ ...draft, exceptions })
                }} />
              </label>
            )}
            <button type="button" className="icon-btn" aria-label="Remove" onClick={() => setDraft({ ...draft, exceptions: draft.exceptions.filter((_, j) => j !== i) })}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </section>
      {error}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save availability'}
      </button>
    </form>
  )
}

// motion.div typo - used motion.div instead of div - fix to div