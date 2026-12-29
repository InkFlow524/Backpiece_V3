'use client'
import { useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import { useApp } from '../ui'
import { addToCalendar } from '../platform.mjs'

export function useSubmission() {
  const { act } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(type, fields, done) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await act(type, fields, setError)
      if (result) done?.(result)
    } finally {
      setBusy(false)
    }
  }
  return {busy, run, error: error && <p className="sc-error" role="alert">{error}</p>}
}

export function dateText(date, options = {weekday:'short',month:'short',day:'numeric'}) {
  return new Date(date).toLocaleDateString('en-US',{...options, timeZone:'UTC'})
}

export function timeText(instant, zone, suffix = false) {
  return new Date(instant).toLocaleTimeString('en-US',{
    hour:'numeric',minute:'2-digit',timeZone:zone, timeZoneName:suffix ? 'short' : undefined,
  })
}

export const duration = minutes => [
  minutes >= 60 && `${Math.floor(minutes / 60)}h`, minutes % 60 && `${minutes % 60}m`,
].filter(Boolean).join(' ')

export const person = (s,id) => s.users.find(user => user.id === id)
export const calendarProjects = (s,me) => me.role === 'studio' ? s.scheduling.projects : s.projects
export const bookable = project => ['active','accepted','requested'].includes(project.status)
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export function AddToCalendar({ item }) {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  async function add() {
    setBusy(true)
    try {
      await addToCalendar(item)
    } catch (error) {
      if (error.name !== 'AbortError') toast('Could not open Calendar. Try Export .ics in Schedule.')
    } finally {
      setBusy(false)
    }
  }
  return <button type="button" className="btn small ghost" onClick={add} disabled={busy}
    title="One-time calendar entry. Changes will not sync.">
    <CalendarPlus size={14} /> Add to Calendar
  </button>
}

export function Segments({options,value,change,label}) {
  return <div className="sc-segments" role="group" aria-label={label}>
    {options.map(([key,title]) =>
      <button key={key} type="button" aria-pressed={key === value} onClick={() => change(key)}>{title}</button>)}
  </div>
}

export function Notice({prefs}) {
  return <small>
    {prefs.moveHours || prefs.cancelHours
      ? `Collector notice · ${prefs.moveHours}h to reschedule, ${prefs.cancelHours}h to cancel.`
      : 'Collectors can move or cancel until the appointment starts.'}
    {' '}Deposits stay on the project.
  </small>
}
