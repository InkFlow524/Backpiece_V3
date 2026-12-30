'use client'
import { CalendarPlus, Check, Clock3, ExternalLink, MapPin, X } from 'lucide-react'
import { googleCalendar } from '../../lib/scheduling/export.mjs'
import { useApp, Avatar } from '../ui'
import { AddToCalendar, duration, person, useSubmission } from './shared'
import { localTime } from '../../lib/scheduling/time.mjs'

const statusLabel = {
  scheduled: 'Scheduled',
  pending: 'Pending approval',
  cancelled: 'Cancelled',
  completed: 'Completed',
  'no-show': 'No-show',
}

export default function AppointmentCard({ item, project, zone, onBook }) {
  const { s, me } = useApp()
  const { run, busy, error } = useSubmission()
  const canManageArtist = me.role === 'artist' && project.artist === me.id
  const studio = me.role === 'studio'
  const collector = person(s, project.collector)
  const tattooArtist = person(s, project.artist)
  const partner = me.role === 'collector' ? tattooArtist : collector
  const wall = localTime(item.start, zone)
  const live = ['scheduled', 'pending'].includes(item.status)
  const pending = item.status === 'pending'
  const movePending = project.appointments.some(a => a.status === 'pending' && a.replaces === item.id)
  function act(type, fields = {}) {
    run(type, { id: project.id, appointment: item.id, ...fields })
  }
  return (
    <article className={`panel sc-appointment sc-${item.status}`}>
      <div className="row sc-appointment-head">
        <div className="sc-date-chip">
          <span>{new Date(`${wall.date}T12:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}</span>
          <strong>{wall.date.slice(8)}</strong>
        </div>
        <div className="row sc-person">
          <Avatar user={partner} size={42} />
          <span>
            <strong>{partner?.name}</strong>
            <small>{project.placement || project.title}</small>
          </span>
        </div>
        <span className={`sc-pill sc-pill-${item.status}`}>{statusLabel[item.status] || item.status}</span>
      </div>
      <div className="stack sc-appointment-body">
        <h3>{project.title}</h3>
        <p>
          {new Date(item.start).toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            timeZone: zone,
            timeZoneName: 'short',
          })}
          {' · '}
          {duration(item.minutes)} · {item.kind === 'consult' ? 'Consultation' : 'Tattoo'}
        </p>
        {item.note && <p className="muted">{item.note}</p>}
        {item.location && (
          <p className="row muted">
            <MapPin size={14} /> {item.location}
          </p>
        )}
        {item.series && (
          <small>
            Visit {item.index} of {item.count}
          </small>
        )}
      </div>
      {live && (
        <div className="row sc-actions wrap">
          {item.status === 'scheduled' && <AddToCalendar item={item} />}
          {item.status === 'scheduled' && (
            <a className="btn small ghost" href={googleCalendar(item)} target="_blank" rel="noreferrer" title="Opens Google Calendar to add this visit manually. Backpiece does not sync calendars.">
              <ExternalLink size={14} /> Google
            </a>
          )}
          {!pending && !movePending && !studio && (
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => onBook?.(project, item)}>
              <CalendarPlus size={14} /> Reschedule
            </button>
          )}
          {(me.role === 'collector' || canManageArtist || studio) && (
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => act('project.cancelAppointment', { note: pending ? 'Withdrawn' : 'Cancelled' })}>
              <X size={14} /> {pending ? 'Withdraw' : 'Cancel'}
            </button>
          )}
          {canManageArtist && item.status === 'scheduled' && Date.parse(item.start) <= Date.now() && (
            <>
              {item.kind === 'consult' && (
                <button type="button" className="btn small" disabled={busy} onClick={() => act('schedule.finishConsult', { note: 'Consultation complete' })}>
                  <Check size={14} /> Finish consult
                </button>
              )}
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => act('schedule.noShow', { note: 'No-show' })}>
                <Clock3 size={14} /> No-show
              </button>
            </>
          )}
        </div>
      )}
      {pending && canManageArtist && (
        <div className="row sc-actions wrap">
          <button type="button" className="btn small primary" disabled={busy} onClick={() => act('schedule.approve', { note: 'Approved' })}>
            Approve
          </button>
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => act('schedule.decline', { note: 'Declined' })}>
            Decline
          </button>
        </div>
      )}
      {pending && me.role === 'collector' && (
        <small className="muted">Waiting for {tattooArtist?.name} to approve this {item.replaces ? 'reschedule' : 'request'}.</small>
      )}
      {movePending && <small className="muted">This visit stays booked until the reschedule request is approved.</small>}
      {error}
    </article>
  )
}