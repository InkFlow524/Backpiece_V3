'use client'
import { useState } from 'react'
import { CalendarSearch, Globe2, Repeat2 } from 'lucide-react'
import { Modal, useApp } from '../ui'
import { instants, localTime, shift } from '../../lib/scheduling/time.mjs'
import { bookable, calendarProjects, dateText, deviceZone, Notice, person, Segments, timeText, useSubmission } from './shared'
import { prefsFor } from './prefs'

function BookingForm({project:p, item, date, initialKind, onClose}) {
  const { s, me, go } = useApp()
  const { run, busy, error } = useSubmission()
  const prefs = prefsFor(s.scheduling?.settings, p.artist)
  const zone = prefs.zone
  const today = localTime(Date.now(),zone).date
  const previous = item && localTime(item.start,zone)
  const [day,setDay] = useState(date && date >= today ? date : shift(previous?.date >= today ? previous.date : today,1))
  const [time,setTime] = useState(previous?.time ?? '13:00')
  const [fold,setFold] = useState(0)
  const [kind,setKind] = useState(item ? item.kind || 'tattoo' : p.status === 'active' ? initialKind : 'consult')
  const rule = prefs[kind]
  function defaultLength(type) {
    const {min,max} = prefs[type]
    return Math.max(min,Math.min(max,type === 'consult' ? 30 : 120))
  }
  const [minutes,setMinutes] = useState(item?.minutes ?? defaultLength(kind))
  const [repeat,setRepeat] = useState(1)
  const [interval,setInterval] = useState(2)
  const [slots,setSlots] = useState(null)
  const [note,setNote] = useState(item?.note ?? '')
  const candidates = instants(day,time,zone)
  const start = candidates[fold] ?? candidates[0]
  const local = deviceZone()
  const pending = me.role === 'collector' && !rule.auto
  const fields = { id:p.id, appointment:item?.id, kind, minutes:Number(minutes) }
  const selected = slots?.find(slot => Date.parse(slot.start) === start)
  function submit(e) {
    e.preventDefault()
    if (start === undefined) return
    run('project.book',{ ...fields, start:new Date(start).toISOString(), repeat:Number(repeat), interval:Number(interval), note },onClose)
  }
  function find() {
    run('schedule.openings',{...fields,date:day},result => setSlots(result.slots))
  }
  function choose(instant) {
    const wall = localTime(instant,zone)
    setTime(wall.time)
    setFold(instants(day,wall.time,zone).indexOf(Date.parse(instant)))
  }
  return <form className="stack sc-form" onSubmit={submit}>
    {p.status === 'active' && !item
      ? <Segments label="Appointment type" options={[['tattoo','Tattoo'],['consult','Consultation']]} value={kind}
          change={type => {setKind(type);setMinutes(defaultLength(type));setSlots(null)}}/>
      : <div className="sc-note">
        <b>{kind === 'consult' ? 'Consultation' : 'Tattoo session'}</b>
        {p.status === 'accepted' && <p>To book tattoo time, first pay the ${p.deposit} project deposit.{' '}
          <button type="button" className="text-link" onClick={() => go(`project/${p.id}`)}>Open project</button></p>}
        {p.status === 'requested' && <p>Tattoo time opens after approval and any required deposit.</p>}
      </div>}
    <div className="row sc-zone"><Globe2 size={15}/> Artist time · {zone.replaceAll('_',' ')}</div>
    <div className="sc-pair">
      <label>Date<input name="date" type="date" required min={today} max={shift(today,730)} value={day}
        onChange={e => {setDay(e.target.value);setFold(0);setSlots(null)}}/></label>
      <label>Start time<input name="time" type="time" required value={time}
        onChange={e => {setTime(e.target.value);setFold(0)}}/></label>
    </div>
    {!candidates.length && day && time && <p role="alert" className="sc-error">That local time doesn’t exist after the clock change.</p>}
    {candidates.length > 1 && <label>Clock change · choose a time<select value={fold} onChange={e => setFold(Number(e.target.value))}>
      {candidates.map((instant,i) => <option key={instant} value={i}>{timeText(instant,zone,true)}</option>)}
    </select></label>}
    {start !== undefined && local !== zone && <small>Your time · {dateText(localTime(start,local).date)}, {timeText(start,local,true)}</small>}
    <div className="sc-pair sc-length">
      <label>Length (minutes)<input type="number" name="minutes" required min={rule.min} max={rule.max} value={minutes}
        onChange={e => {setMinutes(e.target.value);setSlots(null)}}/></label>
      <button type="button" className="btn ghost" disabled={busy || !day || !minutes} onClick={find}>
        <CalendarSearch size={16}/> Find times
      </button>
    </div>
    <small>{rule.min}–{rule.max} min · {rule.before} min setup / {rule.after} min cleanup</small>
    {slots && <div className="sc-openings" aria-live="polite">
      {slots.length ? slots.map(slot => <button key={slot.start} type="button" aria-pressed={selected?.start === slot.start} onClick={() => choose(slot.start)}>
        {timeText(slot.start,zone,true)}
      </button>) : <small>No suggested openings. Try a shorter visit or another date.</small>}
    </div>}
    {selected?.location && <b>Guest spot · {selected.location}</b>}
    {!item && <details className="sc-repeat">
      <summary><Repeat2 size={16}/> {repeat > 1 ? `${repeat} visits · every ${interval} week${interval === 1 ? '' : 's'}` : 'Repeat appointment'}</summary>
      <div className="sc-pair">
        <label>Visits including first<select value={repeat} onChange={e => setRepeat(Number(e.target.value))}>
          {Array.from({length:12},(_,i)=><option key={i}>{i+1}</option>)}
        </select></label>
        <label>Weeks apart<select value={interval} onChange={e => setInterval(Number(e.target.value))}>
          {Array.from({length:12},(_,i)=><option key={i}>{i+1}</option>)}
        </select></label>
      </div>
      <small>Each visit starts at the same artist-local time. All dates must be available.</small>
    </details>}
    <label>Details<textarea name="note" rows={2} maxLength={500} placeholder="What’s planned for this visit?" value={note} onChange={e=>setNote(e.target.value)}/></label>
    <Notice prefs={prefs}/>
    {pending && <small>{item ? 'Your original booking stays in place until the new time is approved.' : 'The artist must approve each requested visit.'}</small>}
    {error}
    <button className="btn primary" disabled={busy || start === undefined}>
      {busy ? 'Checking…' : pending ? item ? 'Request reschedule' : 'Request appointment' : item ? 'Reschedule appointment' :
        repeat > 1 ? `Book ${repeat} visits` : 'Book appointment'}
    </button>
  </form>
}

export function BookingDialog({project, item, onClose, date, initialKind='tattoo'}) {
  const {s,me} = useApp()
  const projects = calendarProjects(s,me).filter(bookable)
  const [id,setId] = useState(project?.id || projects.find(p => p.status === 'active')?.id || projects[0]?.id)
  const selected = projects.find(p => p.id === id)
  const title = p => [p.title,person(s,me.role === 'collector' ? p.artist : p.collector)?.name,
    me.role === 'studio' && person(s,p.artist)?.name].filter(Boolean).join(' · ')
  return <Modal title={item ? 'Reschedule appointment' : 'Book appointment'} onClose={() => onClose()}>
    <div className="stack sc-form">
      {project ? selected && <b>{title(selected)}</b> : <label>Project<select value={id} onChange={e=>setId(e.target.value)}>
        {projects.map(p => <option key={p.id} value={p.id}>{title(p)}</option>)}
      </select></label>}
      {selected ? <BookingForm key={id} project={selected} item={item} date={date} initialKind={initialKind} onClose={onClose}/> :
        <p className="muted">This project is no longer available for booking.</p>}
    </div>
  </Modal>
}
