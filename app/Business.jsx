'use client'

import { useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Clock3,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UserRoundPlus,
  Users,
  X,
} from 'lucide-react'
import { Avatar, Modal, Upload, useApp } from './ui'
import './business.css'

const byId = (list, id) => list.find((item) => item.id === id)
const money = (amount) =>
  amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  })
const dayLabel = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const timeLabel = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

function Nav({ items, current }) {
  const { go } = useApp()
  return (
    <nav className="biz-nav" aria-label="Workspace navigation">
      {items.map(([route, label, Icon]) => (
        <button key={route} aria-current={route === current ? 'page' : undefined} onClick={() => go(route)}>
          {Icon && <Icon size={16} />} {label}
        </button>
      ))}
    </nav>
  )
}

function Empty({ children }) {
  return <p className="biz-empty">{children}</p>
}

function Person({ user, detail, size = 42, onClick }) {
  const { go } = useApp()
  return (
    <button className="biz-person" onClick={onClick || (() => go(`profile/${user.id}`))}>
      <Avatar user={user} size={size} />
      <span>
        <strong>{user.name}</strong>
        <small>{detail || `@${user.handle.replace(/^@/, '')}`}</small>
      </span>
    </button>
  )
}

function SearchBox({ value, onChange, label }) {
  return (
    <label className="biz-search">
      <Search size={17} />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        aria-label={label}
      />
    </label>
  )
}

function artwork(s, studio) {
  const authors = new Set([studio.id, ...studio.members.map((m) => m.artist)])
  return s.posts.filter((p) => authors.has(p.author) && p.privacy === 'public' && p.image)
}

function StudioCover({ studio, compact }) {
  const { s, go, me } = useApp()
  const work = artwork(s, studio)
  const cover = studio.image || work[0]?.image
  return (
    <div className={`biz-cover ${compact ? 'biz-compact' : ''}`}>
      {cover && <img src={cover} alt="" />}
      <div className="biz-cover-body">
        <div className="biz-line">
          <Avatar user={byId(s.users, studio.id)} size={compact ? 40 : 60} />
          <div>
            {compact ? <h2>{studio.name}</h2> : <h1>{studio.name}</h1>}
            <div className="biz-meta">
              {studio.location && (
                <span>
                  <MapPin size={14} />
                  {studio.location}
                </span>
              )}
              <span>
                <Users size={14} />
                {studio.members.length} artist{studio.members.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>
        </div>
        {compact ? (
          <button className="btn biz-stretch" onClick={() => go(`studio/${studio.id}`)}>
            View studio <ArrowUpRight size={16} />
          </button>
        ) : (
          me.id !== studio.id && (
            <button className="btn primary" onClick={() => go(`messages/${studio.id}`)}>
              <MessageCircle size={16} /> Message studio
            </button>
          )
        )}
      </div>
    </div>
  )
}

function Studios() {
  const { s, go, me } = useApp()
  const [filter, setFilter] = useState('')
  const shown = s.studios.filter((studio) =>
    [studio.name, studio.location, ...studio.members.map((m) => byId(s.users, m.artist).name)]
      .join(' ')
      .toLowerCase()
      .includes(filter.toLowerCase()),
  )
  return (
    <>
      <div className="biz-heading">
        <h1>Studios</h1>
        {me.role === 'studio' && (
          <button className="btn primary" onClick={() => go(`studio/${me.id}`)}>
            Manage my studio <ArrowRight size={16} />
          </button>
        )}
      </div>
      <SearchBox label="Find a studio by name, artist or city" value={filter} onChange={setFilter} />
      {s.studios
        .filter((t) => t.invitations.some((i) => i.artist === me.id))
        .map((t) => (
          <Invitation key={t.id} studio={t} />
        ))}
      <div className="biz-gallery">
        {shown.map((t) => (
          <StudioCover key={t.id} studio={t} compact />
        ))}
      </div>
      {!shown.length && <Empty>No studios found.</Empty>}
    </>
  )
}

function EditStudio({ studio, close }) {
  const { act } = useApp()
  const [image, setImage] = useState(studio.image)
  async function submit(event) {
    event.preventDefault()
    if (
      await act('business.studio.edit', {
        studio: studio.id,
        image,
        ...Object.fromEntries(new FormData(event.currentTarget)),
      })
    )
      close()
  }
  return (
    <Modal title="Edit studio page" onClose={close}>
      <form className="stack" onSubmit={submit}>
        <Upload label="Cover photo" value={image} onChange={setImage} />
        <label>
          Studio name
          <input name="name" defaultValue={studio.name} maxLength={60} required />
        </label>
        <label>
          About
          <textarea name="bio" rows={3} defaultValue={studio.bio} maxLength={500} />
        </label>
        <label>
          City
          <input name="location" defaultValue={studio.location} maxLength={80} />
        </label>
        <label>
          Address
          <input name="address" defaultValue={studio.address} maxLength={180} />
        </label>
        <label>
          Opening hours
          <input name="hours" defaultValue={studio.hours} maxLength={200} />
        </label>
        <button className="btn primary">Save public page</button>
      </form>
    </Modal>
  )
}

function InviteArtist({ studio, close }) {
  const { s, act } = useApp()
  const artists = s.users.filter(
    (u) => u.role === 'artist' && ![...studio.members, ...studio.invitations].some((m) => m.artist === u.id),
  )
  async function submit(event) {
    event.preventDefault()
    if (
      await act('business.studio.invite', {
        studio: studio.id,
        ...Object.fromEntries(new FormData(event.currentTarget)),
      })
    )
      close()
  }
  return (
    <Modal title="Invite artist" onClose={close}>
      {artists.length ? (
        <form className="stack" onSubmit={submit}>
          <label>
            Artist
            <select name="artist" required defaultValue="">
              <option value="" disabled>
                Select an artist
              </option>
              {artists.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.handle}
                </option>
              ))}
            </select>
          </label>
          <label>
            Membership
            <select name="kind">
              <option value="resident">Resident</option>
              <option value="guest">Guest</option>
            </select>
          </label>
          <p className="muted">Artists choose whether to share their calendar when they accept.</p>
          <button className="btn primary">Send invitation</button>
        </form>
      ) : (
        <Empty>All available artists are already invited or listed.</Empty>
      )}
    </Modal>
  )
}

function Invitation({ studio }) {
  const { me, act } = useApp()
  const [scheduling, setScheduling] = useState(false)
  const invitation = studio.invitations.find((i) => i.artist === me.id)
  if (!invitation) return null
  const reply = (action) => act(`business.studio.${action}`, { studio: studio.id, artist: me.id, scheduling })
  return (
    <section className="panel stack">
      <h3>
        {studio.name} invited you as a {invitation.kind} artist
      </h3>
      <p className="muted">Joining displays your profile and public artwork on the studio page.</p>
      <label className="biz-check">
        <input type="checkbox" checked={scheduling} onChange={(e) => setScheduling(e.target.checked)} />
        Allow the studio to see clients and manage appointments
      </label>
      <div className="biz-line">
        <button className="btn primary" onClick={() => reply('accept')}>
          Join studio
        </button>
        <button className="btn ghost" onClick={() => reply('decline')}>
          Decline
        </button>
      </div>
    </section>
  )
}

function StudioRoster({ studio }) {
  const { s, me, act, go } = useApp()
  const [confirm, setConfirm] = useState(null)
  const owner = me.id === studio.id
  return (
    <div className="stack">
      {['resident', 'guest'].map((kind) => {
        const members = studio.members.filter((m) => m.kind === kind)
        return members.length ? (
          <section className="panel" key={kind}>
            <h2>{kind === 'resident' ? 'Resident' : 'Guest'} artists</h2>
            {members.map(({ artist, scheduling }) => {
              const user = byId(s.users, artist)
              const self = artist === me.id
              return (
                <div key={artist} className="biz-item">
                  <Person user={user} detail={user.styles.join(' · ')} />
                  {owner || self ? (
                    <div className="biz-line">
                      {owner ? (
                        <span className="biz-sub">{scheduling ? 'Calendar shared' : 'Listing only'}</span>
                      ) : (
                        <label className="biz-check">
                          <input
                            type="checkbox"
                            checked={scheduling}
                            onChange={(e) =>
                              act('business.studio.permission', {
                                studio: studio.id,
                                artist,
                                scheduling: e.target.checked,
                              })
                            }
                          />
                          Allow appointment management
                        </label>
                      )}
                      <button className="btn ghost small" onClick={() => setConfirm(user)}>
                        {self ? 'Leave' : 'Remove'}
                      </button>
                    </div>
                  ) : (
                    <button
                      className="btn small"
                      onClick={() =>
                        go(`${me.role === 'collector' && user.open ? 'consult' : 'profile'}/${artist}`)
                      }
                    >
                      {me.role === 'collector' && user.open ? 'Consult' : 'Profile'} <ArrowUpRight size={14} />
                    </button>
                  )}
                </div>
              )
            })}
          </section>
        ) : null
      })}
      {!studio.members.length && <Empty>No artists listed yet.</Empty>}
      {owner && studio.invitations.length > 0 && (
        <section className="panel">
          <h2>Pending invitations</h2>
          {studio.invitations.map((i) => (
            <div className="biz-item" key={i.artist}>
              <Person user={byId(s.users, i.artist)} detail={`Invited · ${i.kind}`} />
              <button
                className="btn small ghost"
                onClick={() => act('business.studio.decline', { studio: studio.id, artist: i.artist })}
              >
                Withdraw
              </button>
            </div>
          ))}
        </section>
      )}
      {confirm && (
        <Modal
          title={owner ? `Remove ${confirm.name}?` : `Leave ${studio.name}?`}
          onClose={() => setConfirm(null)}
        >
          <div className="stack">
            <p>
              The public listing and studio calendar access will end. Existing appointments stay with the artist.
            </p>
            <button
              className="btn primary"
              onClick={async () => {
                if (await act('business.studio.remove', { studio: studio.id, artist: confirm.id }))
                  setConfirm(null)
              }}
            >
              {owner ? 'Remove artist' : 'Leave studio'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function StudioPage() {
  const { s, me, id, go } = useApp()
  const [dialog, setDialog] = useState('')
  const close = () => setDialog('')
  const studio = byId(s.studios, id)
  if (!studio) return <Empty>Studio not found.</Empty>
  const owner = me.id === id
  const work = artwork(s, studio)
  return (
    <>
      <div className="biz-heading">
        <button className="biz-link" onClick={() => go('studios')}>
          <Building2 size={16} /> All studios
        </button>
        {owner && (
          <div className="biz-line">
            <button className="btn ghost small" onClick={() => setDialog('edit')}>
              <Pencil size={14} /> Edit page
            </button>
            <button className="btn primary small" onClick={() => setDialog('invite')}>
              <UserRoundPlus size={14} /> Invite artist
            </button>
          </div>
        )}
      </div>
      <StudioCover studio={studio} />
      <Invitation studio={studio} />
      <div className="biz-columns">
        <StudioRoster studio={studio} />
        <aside className="stack">
          <section className="panel stack">
            <h2>Studio information</h2>
            {studio.bio && <p className="biz-copy">{studio.bio}</p>}
            {studio.address && (
              <p className="biz-icon-line">
                <MapPin size={17} />
                {studio.address}
              </p>
            )}
            {studio.hours && (
              <p className="biz-icon-line">
                <Clock3 size={17} />
                {studio.hours}
              </p>
            )}
            <button className="biz-link" onClick={() => go(`profile/${studio.id}`)}>
              View profile <ArrowUpRight size={15} />
            </button>
          </section>
          {owner && (
            <section className="panel stack">
              <h2>Studio activity</h2>
              <button className="biz-link" onClick={() => go('workspace')}>
                Manage appointments <ArrowRight size={15} />
              </button>
              {studio.activity.length ? (
                <div className="biz-scroll">
                  {studio.activity.map((item) => (
                    <div className="biz-log" key={item.id}>
                      <span>{item.detail}</span>
                      <small>{dayLabel(item.created)}</small>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>No recent changes.</Empty>
              )}
            </section>
          )}
        </aside>
      </div>
      <h2>Collective work</h2>
      {work.length ? (
        <div className="biz-work">
          {work.map((post) => (
            <button key={post.id} onClick={() => go(`post/${post.id}`)}>
              <img src={post.image} alt={post.title} loading="lazy" />
              <span>{byId(s.users, post.author)?.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <Empty>Public pieces by studio artists appear here.</Empty>
      )}
      {dialog === 'edit' && <EditStudio studio={studio} close={close} />}
      {dialog === 'invite' && <InviteArtist studio={studio} close={close} />}
    </>
  )
}

function localInput(iso) {
  const value = new Date(iso)
  return new Date(+value - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

const sum = (items, key) => items.reduce((total, item) => total + item[key], 0)
const duration = (min) => `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`

function Stats({ items }) {
  return (
    <div className="biz-stats">
      {items.map(([label, value, route]) => (
        <Metric key={label} label={label} value={value} route={route} />
      ))}
    </div>
  )
}

function Metric({ label, value, route }) {
  const { go } = useApp()
  const Tag = route ? 'button' : 'div'
  return (
    <Tag className="biz-metric" onClick={route ? () => go(route) : undefined}>
      <span>
        {label}
        {route && <ArrowUpRight size={15} />}
      </span>
      <strong>{value}</strong>
    </Tag>
  )
}

function StudioBooking({ booking, close }) {
  const { s, act } = useApp()
  const [cancel, setCancel] = useState(false)
  const action = !booking.id ? 'Book appointment' : cancel ? 'Cancel appointment' : 'Reschedule'
  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const fields = { id: booking.project || form.get('project'), appointment: booking.id, note: form.get('note') }
    if (!cancel)
      Object.assign(fields, {
        start: new Date(form.get('start')).toISOString(),
        minutes: Number(form.get('minutes')),
      })
    if (await act(cancel ? 'project.cancelAppointment' : 'project.book', fields)) close()
  }
  return (
    <Modal title={action} onClose={close}>
      <form className="stack" onSubmit={submit}>
        {booking.id ? (
          <p>
            {byId(s.users, booking.client).name} with {byId(s.users, booking.artist).name} ·{' '}
            {dayLabel(booking.start)}, {timeLabel(booking.start)}
          </p>
        ) : (
          <label>
            Client & artist
            <select name="project" required defaultValue="">
              <option value="" disabled>
                Choose an active project
              </option>
              {s.business.bookable.map((p) => (
                <option key={p.id} value={p.id}>
                  {byId(s.users, p.client).name} · {byId(s.users, p.artist).name} · {p.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        )}
        {!cancel && (
          <>
            <label>
              Start
              <input
                type="datetime-local"
                name="start"
                required
                defaultValue={booking.start && localInput(booking.start)}
              />
            </label>
            <label>
              Duration in minutes
              <input
                type="number"
                name="minutes"
                min="15"
                max="720"
                defaultValue={booking.minutes || 120}
                required
              />
            </label>
          </>
        )}
        <label>
          {cancel ? 'Reason for cancellation' : 'Appointment details'}
          <textarea name="note" maxLength={500} required={cancel} />
        </label>
        <button className="btn primary">{cancel ? 'Confirm cancellation' : action}</button>
        {booking.id && (
          <button type="button" className="btn ghost" onClick={() => setCancel(!cancel)}>
            {cancel ? 'Reschedule instead' : 'Cancel appointment'}
          </button>
        )}
      </form>
    </Modal>
  )
}

function Agenda() {
  const { me, s, go } = useApp()
  const studio = me.role === 'studio'
  const [range, setRange] = useState('Week')
  const [edit, setEdit] = useState(null)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(start.getDate() + (range === 'Today' ? 1 : 7))
  const slots = s.business.bookings.filter(
    (b) => Date.parse(b.start) >= +start && (range === 'All' || Date.parse(b.start) < +end),
  )
  return (
    <section className="panel stack">
      <div className="biz-heading">
        <h2>Appointments</h2>
        <div className="biz-switch">
          {['Today', 'Week', 'All'].map((label) => (
            <button key={label} aria-pressed={range === label} onClick={() => setRange(label)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        {range !== 'All' && (
          <p className="biz-sub">
            {dayLabel(start)}
            {range === 'Week' && ` – ${dayLabel(+end - 1)}`} · {slots.length} scheduled ·{' '}
            {duration(sum(slots, 'minutes'))}
          </p>
        )}
        {slots.map((b) => (
          <button
            key={b.id}
            className="biz-slot"
            onClick={() => (studio ? setEdit(b) : go(`project/${b.project}`))}
          >
            <span className="biz-date">
              <strong>{timeLabel(b.start)}</strong>
              <small>{dayLabel(b.start)}</small>
            </span>
            <span>
              <strong>{byId(s.users, b.client).name}</strong>
              <small>
                {studio ? `With ${byId(s.users, b.artist).name}` : byId(s.projects, b.project).title} ·{' '}
                {duration(b.minutes)}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        ))}
        {!slots.length && (
          <Empty>
            {studio && !s.business.bookable.length
              ? 'No active projects with calendar access. Artists can grant access from your studio page.'
              : 'No appointments in this period.'}
          </Empty>
        )}
      </div>
      {studio ? (
        s.business.bookable.length > 0 && (
          <button className="btn" onClick={() => setEdit({})}>
            <Plus size={16} /> Book appointment
          </button>
        )
      ) : (
        <button className="biz-link" onClick={() => go('schedule')}>
          <CalendarDays size={16} /> Open calendar <ArrowRight size={15} />
        </button>
      )}
      {edit && <StudioBooking booking={edit} close={() => setEdit(null)} />}
    </section>
  )
}

function Reminders({ preview = false }) {
  const { s, act, go } = useApp()
  const [open, setOpen] = useState(false)
  const { reminders } = s.business
  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (await act('business.remind', { text: form.get('text'), due: new Date(form.get('due')).toISOString() }))
      setOpen(false)
  }
  return (
    <section className="panel stack">
      <div className="biz-heading">
        <h2>Reminders</h2>
        <button className="btn small" onClick={() => setOpen(true)}>
          <Plus size={15} /> Add
        </button>
      </div>
      {reminders.length ? (
        <div>
          {(preview ? reminders.slice(0, 3) : reminders).map((item) => (
            <div key={item.id} className="biz-item">
              <div className="biz-detail">
                <strong>{item.text}</strong>
                <small className={Date.parse(item.due) <= Date.now() ? 'biz-due' : ''}>
                  {dayLabel(item.due)} · {timeLabel(item.due)}
                </small>
              </div>
              <button className="btn small ghost" onClick={() => act('business.dismiss', { id: item.id })}>
                <Check size={14} /> Done
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">
          Set a private follow-up for yourself or draft a client reminder with the assistant.
        </p>
      )}
      {preview && reminders.length > 3 && (
        <button className="biz-link" onClick={() => go('workspace/reminders')}>
          All reminders <ArrowRight size={15} />
        </button>
      )}
      <button className="biz-link" onClick={() => go('assistant')}>
        <Sparkles size={16} /> Draft client reminder
      </button>
      {open && (
        <Modal title="Private reminder" onClose={() => setOpen(false)}>
          <form className="stack" onSubmit={submit}>
            <label>
              Remind me to
              <input name="text" maxLength={240} required placeholder="Check in on healed work" />
            </label>
            <label>
              When
              <input type="datetime-local" name="due" defaultValue={localInput(Date.now() + 3600000)} required />
            </label>
            <p className="muted">Only you will see this in your in-app notifications.</p>
            <button className="btn primary">Save reminder</button>
          </form>
        </Modal>
      )}
    </section>
  )
}

function Waitlist() {
  const { s, act, go } = useApp()
  const [open, setOpen] = useState(false)
  const { waitlist } = s.business
  const available = s.users.filter(
    (user) => user.role === 'collector' && !waitlist.some((r) => r.client === user.id),
  )
  async function submit(event) {
    event.preventDefault()
    if (await act('business.waitlist', Object.fromEntries(new FormData(event.currentTarget)))) setOpen(false)
  }
  return (
    <section className="panel stack">
      <div className="biz-heading">
        <h2>Waitlist · {waitlist.length}</h2>
        <button className="btn small" onClick={() => setOpen(true)}>
          <Plus size={15} /> Add client
        </button>
      </div>
      {waitlist.length ? (
        <div>
          {waitlist.map((entry) => (
            <div key={entry.id} className="biz-item">
              <div className="biz-detail">
                <Person user={byId(s.users, entry.client)} detail={`Waiting since ${dayLabel(entry.created)}`} />
                {entry.text && <p className="biz-copy">{entry.text}</p>}
              </div>
              <div className="biz-line">
                <button className="btn small" onClick={() => go(`messages/${entry.client}`)}>
                  <MessageCircle size={15} /> Message
                </button>
                <button className="btn small ghost" onClick={() => act('business.unlist', { id: entry.id })}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>Add clients who’d like to hear about an opening.</Empty>
      )}
      {open && (
        <Modal title="Add to waitlist" onClose={() => setOpen(false)}>
          {available.length ? (
            <form className="stack" onSubmit={submit}>
              <label>
                Client
                <select name="client" required defaultValue="">
                  <option value="" disabled>
                    Choose a collector
                  </option>
                  {available.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.handle}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Preferences
                <textarea name="text" placeholder="Design, timing, availability…" maxLength={400} />
              </label>
              <button className="btn primary">Add to waitlist</button>
            </form>
          ) : (
            <Empty>All available collectors are already listed.</Empty>
          )}
        </Modal>
      )}
    </section>
  )
}

function ClientPanel({ client, close }) {
  const { s, act, go } = useApp()
  const user = byId(s.users, client.id)
  async function save(event) {
    event.preventDefault()
    if (await act('business.note', { client: client.id, text: new FormData(event.currentTarget).get('note') }))
      close()
  }
  return (
    <Modal title={user.name} onClose={close}>
      <div className="stack">
        <div className="biz-heading">
          <Person user={user} />
          <button className="btn small" onClick={() => go(`messages/${client.id}`)}>
            <MessageCircle size={15} /> Message
          </button>
        </div>
        <div className="biz-line">
          <span>{money(client.balance)} due</span> · <span>{duration(client.prepaid)} prepaid</span> ·{' '}
          <span>{client.sessions} sessions</span>
        </div>
        <div>
          <h3>Projects & sessions</h3>
          {client.projects.map((id) => {
            const p = byId(s.projects, id)
            return (
              <button key={id} className="biz-item biz-open" onClick={() => go(`project/${id}`)}>
                <span className="biz-detail">
                  <strong>{p.title}</strong>
                  <small>
                    {p.status} · {p.sessions.length} sessions
                  </small>
                </span>
                <span className="biz-line">
                  {p.status === 'active' ? 'Record session' : 'View'} <ChevronRight size={16} />
                </span>
              </button>
            )
          })}
          {!client.projects.length && <Empty>No projects yet.</Empty>}
        </div>
        <form className="stack" onSubmit={save}>
          <label>
            Private artist notes
            <textarea
              rows={4}
              name="note"
              defaultValue={client.note}
              maxLength={2000}
              placeholder="Preferences and details for your next session"
            />
          </label>
          <button className="btn primary">Save notes</button>
        </form>
      </div>
    </Modal>
  )
}

function Clients() {
  const { s, go } = useApp()
  const [filter, setFilter] = useState('')
  const [clientId, setClientId] = useState('')
  const selected = byId(s.business.clients, clientId)
  const shown = s.business.clients.filter(({ id }) => {
    const user = byId(s.users, id)
    return `${user.name} ${user.handle}`.toLowerCase().includes(filter.toLowerCase())
  })
  return (
    <section className="panel stack">
      <div className="biz-heading">
        <h2>Client directory</h2>
        <button className="btn small" onClick={() => go('projects')}>
          Manage projects <ArrowUpRight size={14} />
        </button>
      </div>
      <SearchBox label="Search clients" value={filter} onChange={setFilter} />
      {shown.length ? (
        <div>
          {shown.map((c) => (
            <div key={c.id} className="biz-item">
              <Person
                user={byId(s.users, c.id)}
                detail={`${c.projects.length} projects · ${c.sessions} sessions`}
                onClick={() => setClientId(c.id)}
              />
              <div className="biz-line">
                <span className="biz-sub">
                  {money(c.balance)} due · {duration(c.prepaid)} prepaid
                </span>
                <button className="btn small" onClick={() => setClientId(c.id)}>
                  Manage <ChevronRight size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>{filter ? 'No clients found.' : 'Your project and waitlist clients will appear here.'}</Empty>
      )}
      {selected && <ClientPanel client={selected} close={() => setClientId('')} />}
    </section>
  )
}

function ProjectRow({ project, detail }) {
  const { s, go } = useApp()
  return (
    <button className="biz-item biz-open" onClick={() => go(`project/${project.id}`)}>
      <span className="biz-line">
        {project.image && <img className="biz-thumb" src={project.image} alt="" />}
        <span className="biz-detail">
          <strong>{project.title}</strong>
          <small>{byId(s.users, project.collector).name}</small>
        </span>
      </span>
      <span className="biz-line biz-sub">
        {detail}
        <ChevronRight size={15} />
      </span>
    </button>
  )
}

function Dashboard() {
  const { me, s, go } = useApp()
  if (me.role === 'studio') {
    const studio = byId(s.studios, me.id)
    return (
      <div className="biz-columns">
        <Agenda />
        <aside className="panel stack">
          <h2>{studio.name}</h2>
          <p className="muted">
            You can book, reschedule and cancel appointments for artists who share their calendars.
          </p>
          <div>
            {studio.members.map((m) => (
              <div key={m.artist} className="biz-item">
                <Person
                  user={byId(s.users, m.artist)}
                  detail={`${m.kind} · ${m.scheduling ? 'Calendar shared' : 'Listing only'}`}
                />
              </div>
            ))}
          </div>
          <button className="btn" onClick={() => go(`studio/${studio.id}`)}>
            Manage studio <ArrowRight size={15} />
          </button>
        </aside>
      </div>
    )
  }
  const { clients, payments, waitlist, inactive } = s.business
  const requests = s.projects.filter((p) => ['requested', 'accepted'].includes(p.status))
  const active = s.projects.filter((p) => p.status === 'active')
  const thisMonth = localInput(Date.now()).slice(0, 7)
  return (
    <>
      <Stats
        items={[
          [
            'Received this month',
            money(
              sum(
                payments.filter((p) => localInput(p.created).startsWith(thisMonth)),
                'amount',
              ),
            ),
            'analytics',
          ],
          ['Outstanding', money(sum(clients, 'balance')), 'analytics'],
          ['Active projects', active.length, 'projects'],
          ['On waitlist', waitlist.length, 'workspace/waitlist'],
        ]}
      />
      <div className="biz-columns">
        <div className="stack">
          <Agenda />
          <section className="panel">
            <div className="biz-heading">
              <h2>Booking requests</h2>
              <button className="biz-link" onClick={() => go('projects')}>
                Projects <ArrowRight size={15} />
              </button>
            </div>
            {requests.map((p) => (
              <ProjectRow
                key={p.id}
                project={p}
                detail={p.status === 'accepted' ? `${money(p.deposit)} deposit due` : 'Review consultation'}
              />
            ))}
            {!requests.length && <Empty>No open requests or pending deposits.</Empty>}
          </section>
          <section className="panel">
            <div className="biz-heading">
              <h2>Active projects</h2>
              <button className="biz-link" onClick={() => go('bank')}>
                Hour Bank <ArrowRight size={15} />
              </button>
            </div>
            {active.map((p) => (
              <ProjectRow
                key={p.id}
                project={p}
                detail={`${p.sessions.length} sessions · ${duration(p.balance)} prepaid`}
              />
            ))}
            {!active.length && <Empty>Active projects will appear here.</Empty>}
          </section>
        </div>
        <aside className="stack">
          <Reminders preview />
          <section className="panel">
            <h2>Follow up</h2>
            {inactive.map((i) => (
              <ProjectRow key={i.project} project={byId(s.projects, i.project)} detail={`${i.days} days`} />
            ))}
            {!inactive.length && <Empty>No active projects without a session for 60 days.</Empty>}
          </section>
          {s.studios.map((t) => (
            <Invitation key={t.id} studio={t} />
          ))}
        </aside>
      </div>
    </>
  )
}

function Analytics() {
  const { s } = useApp()
  const { clients, payments } = s.business
  const today = new Date()
  const months = Array.from({ length: 6 }, (_, i) => {
    const start = new Date(today.getFullYear(), today.getMonth() - 5 + i, 1)
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1)
    const entries = payments.filter((p) => Date.parse(p.created) >= +start && Date.parse(p.created) < +end)
    return { label: start.toLocaleDateString('en-US', { month: 'short' }), value: sum(entries, 'amount') }
  })
  const max = Math.max(1, ...months.map((m) => Math.abs(m.value)))
  const owing = s.projects.filter(
    (p) => ['accepted', 'active', 'completed'].includes(p.status) && p.price > p.paid,
  )
  const sessions = s.projects.flatMap((p) => p.sessions)
  return (
    <>
      <Stats
        items={[
          ['Received this month', money(months.at(-1).value)],
          ['Total received', money(sum(payments, 'amount'))],
          ['Balances due', money(sum(clients, 'balance'))],
          ['Deposits due', money(sum(clients, 'depositDue'))],
        ]}
      />
      <div className="biz-columns">
        <section className="panel stack">
          <h2>Monthly revenue</h2>
          <div className="biz-chart">
            {months.map((m) => (
              <div key={m.label} className="biz-bar">
                <strong>{money(m.value)}</strong>
                <span style={{ height: `${(Math.abs(m.value) / max) * 75}%` }} data-negative={m.value < 0} />
                <small>{m.label}</small>
              </div>
            ))}
          </div>
          <p className="biz-sub">
            Payments, deposits and prepaid hour purchases less corrections. Includes test transactions.
          </p>
        </section>
        <aside className="panel">
          <h2>Session overview</h2>
          {[
            ['Recorded sessions', sessions.length],
            ['Time tattooed', duration(sum(sessions, 'minutes'))],
            ['Prepaid time left', duration(sum(clients, 'prepaid'))],
            ['Clients', clients.length],
            ['Completed projects', s.projects.filter((p) => p.status === 'completed').length],
          ].map(([name, value]) => (
            <div className="biz-item" key={name}>
              <span className="muted">{name}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </aside>
        <section className="panel">
          <h2>Payment history</h2>
          <div className="biz-scroll">
            {payments.map((p) => (
              <ProjectRow
                key={p.id}
                project={byId(s.projects, p.project)}
                detail={`${dayLabel(p.created)} · ${p.kind} · ${money(p.amount)}`}
              />
            ))}
          </div>
          {!payments.length && <Empty>No payments recorded.</Empty>}
        </section>
        <section className="panel">
          <h2>Outstanding balances</h2>
          {owing.map((p) => (
            <ProjectRow
              key={p.id}
              project={p}
              detail={`${money(p.price - p.paid)}${p.status === 'accepted' ? ` incl. ${money(p.deposit)} deposit` : ''}`}
            />
          ))}
          {!owing.length && <Empty>No outstanding balances.</Empty>}
        </section>
      </div>
    </>
  )
}

const prompts = [
  'Who is booked tomorrow?',
  'Which clients have outstanding balances?',
  'How many prepaid hours does this client have?',
  'Which projects haven’t had a session in 60 days?',
  'How much did I earn this month?',
  'Draft a reminder for tomorrow’s appointment.',
  'Draft a reminder for my next appointment.',
]

function Draft({ item, draft }) {
  const { s, act } = useApp()
  const [text, setText] = useState(draft.text)
  const payload = { id: item.id, draft: draft.id }
  return (
    <div className="biz-draft stack">
      <Person user={byId(s.users, draft.client)} detail={`${dayLabel(draft.start)} · ${timeLabel(draft.start)}`} />
      {draft.status === 'pending' ? (
        <>
          <label>
            Message to client
            <textarea rows={4} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          <div className="biz-line">
            <button
              className="btn primary"
              disabled={!text.trim()}
              onClick={() => act('business.approve', { ...payload, text, approved: true })}
            >
              <Send size={15} /> Approve & send
            </button>
            <button className="btn ghost" onClick={() => act('business.discard', payload)}>
              <X size={15} /> Discard
            </button>
          </div>
        </>
      ) : (
        <>
          {draft.status === 'sent' && <p className="biz-copy">{draft.text}</p>}
          <p className="biz-icon-line">
            {draft.status === 'sent' ? (
              <>
                <Check size={16} /> Sent at {timeLabel(draft.sent)}
              </>
            ) : (
              'Draft discarded'
            )}
          </p>
        </>
      )}
    </div>
  )
}

function Assistant() {
  const { s, act } = useApp()
  const [question, setQuestion] = useState('')
  const [client, setClient] = useState('')
  const [busy, setBusy] = useState(false)
  const { history, clients } = s.business
  async function ask(question) {
    if (!question.trim() || busy) return
    setBusy(true)
    try {
      if (
        await act('business.ask', { question, client, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      )
        setQuestion('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="biz-columns biz-assistant">
      <div className="stack biz-thread">
        <section className="panel stack">
          <h2>Ask about your work</h2>
          <form
            className="biz-query"
            onSubmit={(event) => {
              event.preventDefault()
              ask(question)
            }}
          >
            <input
              aria-label="Ask the assistant"
              placeholder="Who is booked tomorrow?"
              maxLength={400}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button className="btn primary" disabled={!question.trim() || busy}>
              <Send size={16} /> Ask
            </button>
          </form>
          <p className="biz-icon-line">
            <ShieldCheck size={17} /> Answers use your project records. No messages are sent without your approval.
          </p>
        </section>
        {history.map((item) => (
          <section className="panel stack biz-answer" key={item.id}>
            <div className="biz-heading">
              <h3>{item.question}</h3>
              <small>
                {dayLabel(item.created)} · {timeLabel(item.created)}
              </small>
            </div>
            <p className="biz-copy">{item.answer}</p>
            {item.drafts?.map((draft) => (
              <Draft key={draft.id} item={item} draft={draft} />
            ))}
          </section>
        ))}
      </div>
      <aside className="panel stack">
        <label>
          Client for bookings & prepaid hours
          <select value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="">All clients</option>
            {clients.map((c) => (
              <option value={c.id} key={c.id}>
                {byId(s.users, c.id).name}
              </option>
            ))}
          </select>
        </label>
        <div>
          {prompts.map((prompt) => (
            <button className="biz-prompt" key={prompt} onClick={() => ask(prompt)} disabled={busy}>
              {prompt}
              <ArrowUpRight size={16} />
            </button>
          ))}
        </div>
      </aside>
    </div>
  )
}

function Professional() {
  const { me, page, id, go } = useApp()
  if (me.role === 'collector')
    return (
      <section className="panel stack">
        <h1>Your projects</h1>
        <p className="muted">
          The professional workspace is for artists and studios. Manage your bookings, sessions and prepaid hours
          in Projects.
        </p>
        <div className="biz-line">
          <button className="btn primary" onClick={() => go('projects')}>
            Open projects
          </button>
          <button className="btn ghost" onClick={() => go('studios')}>
            Browse studios
          </button>
        </div>
      </section>
    )
  const studio = me.role === 'studio'
  const current = studio ? 'workspace' : page === 'workspace' && id ? `workspace/${id}` : page
  const sections = {
    workspace: Dashboard,
    'workspace/clients': Clients,
    'workspace/reminders': Reminders,
    'workspace/waitlist': Waitlist,
    analytics: Analytics,
    assistant: Assistant,
  }
  const Screen = Object.hasOwn(sections, current) ? sections[current] : Dashboard
  const items = [
    ['workspace', 'Overview', CalendarDays],
    ['workspace/clients', 'Clients', Users],
    ['workspace/waitlist', 'Waitlist', Clock3],
    ['workspace/reminders', 'Reminders', Bell],
    ['analytics', 'Analytics', ChartNoAxesCombined],
    ['assistant', 'Assistant', Sparkles],
  ]
  return (
    <>
      <div className="biz-heading">
        <div>
          <span className="eyebrow">
            {me.name} ·{' '}
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </span>
          <h1>
            {studio
              ? 'Studio workspace'
              : current === 'assistant'
                ? 'Assistant'
                : current === 'analytics'
                  ? 'Analytics'
                  : 'Workspace'}
          </h1>
        </div>
        <div className="biz-line">
          <button className="btn ghost" onClick={() => go('studios')}>
            <Building2 size={16} /> Studios
          </button>
          {!studio && (
            <button className="btn primary" onClick={() => go('projects/new')}>
              <Plus size={16} /> New project
            </button>
          )}
        </div>
      </div>
      {!studio && <Nav items={items} current={current} />}
      <Screen key={current} />
    </>
  )
}

export default function Business() {
  const { me, page, id } = useApp()
  return (
    <div className="biz-root" key={`${me.id}/${page}/${id || ''}`}>
      {page === 'studios' ? <Studios /> : page === 'studio' ? <StudioPage /> : <Professional />}
    </div>
  )
}
