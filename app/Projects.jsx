'use client'

import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CreditCard,
  HeartPulse,
  Hourglass,
  ImagePlus,
  Images,
  Layers3,
  LockKeyhole,
  MessageCircle,
  NotebookPen,
  Plus,
  ReceiptText,
  RotateCcw,
  Send,
  Wallet,
} from 'lucide-react'
import { useApp, Avatar, Upload, Modal } from './ui'
import './projects.css'

const money = (n) => `$${n.toLocaleString('en-US')}`
const duration = (minutes) =>
  [
    Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h` : '',
    minutes % 60 || !minutes ? `${minutes % 60}m` : '',
  ]
    .filter(Boolean)
    .join(' ')
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${duration(Math.abs(n))}`
const date = (iso, time = false) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(time ? { hour: 'numeric', minute: '2-digit' } : {}),
  })
const localTime = (value) => {
  const d = new Date(value)
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const nextAppointment = (p) =>
  p.appointments.filter((a) => a.status === 'scheduled').sort((a, b) => a.start.localeCompare(b.start))[0]
const totalMinutes = (p) => p.sessions.reduce((sum, item) => sum + item.minutes, 0)
const statuses = {
  requested: 'Consultation',
  accepted: 'Deposit due',
  active: 'Active',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Cancelled',
}
const kinds = {
  reference: 'Reference',
  revision: 'Design revision',
  progress: 'Progress photo',
  work: 'Completed artwork',
  healed: 'Healed photo',
}
const records = {
  deposit: 'Deposit',
  payment: 'Payment',
  session: 'Session',
  purchase: 'Hours purchased',
  adjustment: 'Adjustment',
  correction: 'Correction',
}
const names = {
  accept: 'Accept consultation',
  decline: 'Decline request',
  cancel: 'Cancel project',
  pay: 'Test checkout',
  book: 'Book appointment',
  cancelAppointment: 'Cancel appointment',
  session: 'Record session',
  complete: 'Complete project',
  offer: 'Offer a block',
  purchase: 'Buy hours',
  adjust: 'Adjust hours',
  correct: 'Reverse transaction',
  note: 'Private artist note',
  aftercare: 'Share aftercare',
  material: 'Add image',
  shareDraft: 'Share with collector',
}

function LinkButton({ to, children, className = 'btn ghost' }) {
  const { go } = useApp()
  return (
    <button type="button" className={className} onClick={() => go(to)}>
      {children}
    </button>
  )
}

function Empty({ icon: Icon = Layers3, title, children }) {
  return (
    <div className="pj-empty">
      <Icon size={25} />
      <h3>{title}</h3>
      {children}
    </div>
  )
}

function Person({ id, detail, size = 36 }) {
  const { s } = useApp()
  const user = s.users.find((u) => u.id === id)
  if (!user) return null
  return (
    <LinkButton to={`profile/${id}`} className="row pj-person">
      <Avatar user={user} size={size} />
      <span>
        <strong>{user.name}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </LinkButton>
  )
}

function Status({ p }) {
  return <span className={'pj-status pj-' + p.status}>{statuses[p.status]}</span>
}

function ProjectImage({ src }) {
  return src ? (
    <img className="pj-cover" src={src} alt="" />
  ) : (
    <div className="pj-cover pj-blank">
      <NotebookPen size={30} />
    </div>
  )
}

function Metrics({ items }) {
  return (
    <dl className="pj-metrics">
      {items.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Nav({ page }) {
  const links = [
    ['projects', 'Projects', Layers3],
    ['schedule', 'Schedule', CalendarDays],
    ['bank', 'Hour Bank', Hourglass],
    ['aftercare', 'Aftercare', HeartPulse],
  ]
  return (
    <nav className="pj-nav" aria-label="Projects">
      {links.map(([route, label, Icon]) => (
        <LinkButton key={route} to={route} className={page === route ? 'pj-selected' : ''}>
          <Icon size={16} />
          {label}
        </LinkButton>
      ))}
    </nav>
  )
}

function TestPayment({ amount, label }) {
  return (
    <div className="pj-checkout">
      <span className="eyebrow">
        <CreditCard size={15} /> Test checkout
      </span>
      <div className="between">
        <span>{label}</span>
        <b>{money(amount)}</b>
      </div>
      <small>Simulated payment. No card needed and no money will move.</small>
      <input type="hidden" name="amount" value={amount} />
      <input type="hidden" name="checkout" value="test" />
    </div>
  )
}

function Form({ type, data, done, children, submit, icon: Icon = Check }) {
  const { act } = useApp()
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  async function send(e) {
    e.preventDefault()
    if (guard.current) return
    guard.current = true
    setBusy(true)
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    for (const key of ['amount', 'minutes', 'used', 'estimated', 'price', 'deposit', 'budget']) {
      if (key in fields) fields[key] = Number(fields[key])
    }
    if (fields.start) fields.start = new Date(fields.start).toISOString()
    if (fields.private) fields.private = true
    try {
      const result = await act(`project.${type}`, { ...fields, ...data })
      if (result) done(result)
    } finally {
      guard.current = false
      setBusy(false)
    }
  }
  return (
    <form className="stack pj-form" onSubmit={send}>
      {children}
      <button className="btn primary" disabled={busy}>
        <Icon size={17} />
        {busy ? 'Saving…' : submit}
      </button>
    </form>
  )
}

function Quote({ p }) {
  const [price, setPrice] = useState(p?.budget || '')
  return (
    <>
      <label>
        Estimated hours
        <input name="estimated" type="number" placeholder="4" step=".25" min=".25" max="1000" required />
      </label>
      <div className="pj-pair">
        <label>
          Estimate ($)
          <input
            name="price"
            type="number"
            min="1"
            max="1000000"
            placeholder="800"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            required
          />
        </label>
        <label>
          Deposit ($)
          <input name="deposit" type="number" min="0" max={price || 1000000} defaultValue="0" required />
        </label>
      </div>
    </>
  )
}

function Intake({ manual = false }) {
  const { s, me, id, go } = useApp()
  const artist = s.users.find((u) => u.id === id && u.role === 'artist')
  const [image, setImage] = useState('')
  if (!manual && (!artist?.open || me.role !== 'collector'))
    return (
      <Empty title="Consultations unavailable">
        <p className="muted">
          {me.role !== 'collector' ? 'Collectors can request a consultation.' : 'This artist’s books are closed.'}
        </p>
        <LinkButton to="discover">Discover artists</LinkButton>
      </Empty>
    )
  return (
    <div className="pj-intake">
      <LinkButton to={manual ? 'projects' : `profile/${artist.id}`} className="row muted">
        <ArrowLeft size={16} />
        {manual ? 'Projects' : 'Artist profile'}
      </LinkButton>
      <h1>{manual ? 'New project' : 'Request a consultation'}</h1>
      <div className="panel stack">
        {!manual && (
          <Person
            id={id}
            detail={[artist.location, artist.rate && `${money(artist.rate)}/hour`].filter(Boolean).join(' · ')}
            size={50}
          />
        )}
        <Form
          type={manual ? 'create' : 'consult'}
          data={{ image, artist: artist?.id }}
          done={(r) => go(`project/${r.id}`)}
          submit={manual ? 'Create project' : 'Send request'}
        >
          {manual && (
            <label>
              Collector
              <select name="collector" required defaultValue="">
                <option value="" disabled>
                  Choose a client
                </option>
                {s.users
                  .filter((u) => u.role === 'collector')
                  .map((u) => (
                    <option value={u.id} key={u.id}>
                      {u.name} · {u.handle}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            Project title
            <input name="title" placeholder="e.g. Wildflower half sleeve" maxLength={100} required />
          </label>
          <label>
            Design concept
            <textarea
              name="description"
              rows={4}
              placeholder="Describe the subject, mood and details that matter."
              maxLength={2000}
              required
            />
          </label>
          <div className="pj-pair">
            <label>
              Placement
              <input name="placement" maxLength={120} placeholder="Left forearm" required />
            </label>
            <label>
              Approximate size
              <input name="size" maxLength={100} placeholder="6 × 4 inches" />
            </label>
            <label>
              Style
              <input name="style" maxLength={100} placeholder="Blackwork" />
            </label>
            {!manual && (
              <label>
                Budget ($)
                <input type="number" name="budget" min="0" max="1000000" placeholder="Optional" />
              </label>
            )}
          </div>
          <label>
            Availability
            <input name="availability" placeholder="Weekday afternoons" maxLength={500} />
          </label>
          <Upload value={image} onChange={setImage} label="Reference image" />
          {manual && <Quote />}
          <small>
            {manual
              ? 'The client will see the concept and estimate.'
              : 'Only you and the artist will see this request. No payment is due yet.'}
          </small>
        </Form>
      </div>
    </div>
  )
}

function Claim() {
  const { s, me, id, go } = useApp()
  const post = s.posts.find((item) => item.id === id && item.kind === 'flash')
  const existing = s.projects.find((p) => p.post === id && p.status === 'active')
  const limit = post?.exclusive ? 1 : post?.limit || 0
  const left = limit - (post?.claimCount || 0)
  if (existing || !post || post.claimedBy || (limit && left <= 0) || me.role !== 'collector')
    return (
      <Empty
        title={
          existing
            ? 'Already claimed'
            : me.role !== 'collector'
              ? 'Only collectors can claim flash'
              : 'Design unavailable'
        }
      >
        <LinkButton to={existing ? `project/${existing.id}` : 'flash'}>
          {existing ? 'Open project' : 'Browse flash'}
        </LinkButton>
      </Empty>
    )
  return (
    <>
      <LinkButton to={`post/${post.id}`} className="row muted">
        <ArrowLeft size={16} />
        Design details
      </LinkButton>
      <div className="pj-claim">
        <ProjectImage src={post.image} />
        <div className="stack">
          <span className="eyebrow">
            {post.exclusive ? 'Exclusive · 1 of 1' : limit ? `Limited edition · ${left} left` : 'Repeatable flash'}
          </span>
          <h1>{post.title}</h1>
          <Person id={post.author} detail="Artist" />
          <div className="panel">
            <Form
              type="claim"
              data={{ post: post.id, price: post.price }}
              done={(r) => go(`project/${r.id}`)}
              submit={post.deposit ? `Pay ${money(post.deposit)} test deposit & claim` : 'Confirm claim'}
            >
              <label>
                Placement
                <input name="placement" defaultValue={post.placement} maxLength={120} required />
              </label>
              <label>
                Message to the artist
                <textarea
                  name="description"
                  maxLength={2000}
                  placeholder="Sizing, availability or questions"
                  rows={3}
                />
              </label>
              <div className="between">
                <span>Design price</span>
                <strong>{money(post.price)}</strong>
              </div>
              <div className="between muted">
                <span>Remaining after deposit</span>
                <span>{money(post.price - post.deposit)}</span>
              </div>
              <TestPayment amount={post.deposit} label="Deposit due now" />
              <small>Confirm to create your project, then choose an appointment.</small>
            </Form>
          </div>
        </div>
      </div>
    </>
  )
}

function BookingFields({ item }) {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(13, 0, 0, 0)
  return (
    <>
      <label>
        Appointment date & time
        <input
          type="datetime-local"
          name="start"
          required
          min={localTime(Date.now())}
          defaultValue={localTime(item?.start || tomorrow)}
        />
      </label>
      <small>Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
      <label>
        Length (minutes)
        <input type="number" name="minutes" min="15" max="720" required defaultValue={item?.minutes || 120} />
      </label>
      <label>
        Details
        <textarea
          name="note"
          defaultValue={item?.note}
          maxLength={500}
          rows={3}
          placeholder="What’s planned for this session?"
        />
      </label>
    </>
  )
}

function SessionFields({ p, item }) {
  const [minutes, setMinutes] = useState(item?.minutes || 120)
  const [used, setUsed] = useState(null)
  const cap = Math.min(Number(minutes), p.balance)
  return (
    <>
      {item && (
        <span className="row muted">
          <CalendarDays size={16} />
          {date(item.start, true)}
        </span>
      )}
      <label>
        Actual duration (minutes)
        <input
          type="number"
          min="1"
          max="720"
          value={minutes}
          name="minutes"
          required
          onChange={(e) => {
            setMinutes(e.target.value)
            setUsed(null)
          }}
        />
      </label>
      <div className="pj-checkout">
        <div className="between">
          <b>Hour Bank</b>
          <span>{duration(p.balance)} available</span>
        </div>
        <label>
          Deduct (minutes)
          <input
            name="used"
            type="number"
            value={used ?? cap}
            min="0"
            max={cap}
            onChange={(e) => setUsed(e.target.value)}
            required
          />
        </label>
        <small>{duration(Math.max(0, p.balance - (used ?? cap)))} remaining after this session</small>
      </div>
    </>
  )
}

function BlockFields({ p, artist, item, offer }) {
  const [hours, setHours] = useState(2)
  const amount = item ? item.amount : Math.round(hours * p.rate)
  return (
    <>
      {item ? (
        <p>
          {duration(item.minutes)} block · {item.note || p.title}
        </p>
      ) : (
        <>
          <label>
            Block size (hours)
            <input
              type="number"
              step=".25"
              min=".25"
              max="100"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              required
            />
          </label>
          <input type="hidden" name="minutes" value={hours * 60} />
        </>
      )}
      {artist ? (
        <label>
          {offer ? 'Offer price' : 'Amount received'} ($)
          <input
            name="amount"
            type="number"
            min="1"
            max="1000000"
            key={amount}
            defaultValue={amount || ''}
            required
          />
        </label>
      ) : (
        <TestPayment amount={amount} label={item ? 'Artist offer' : `${money(p.rate)} / hour`} />
      )}
      <small>
        {offer
          ? 'The collector can purchase this block from their Hour Bank.'
          : 'This payment counts toward the project total. Hours stay with this project.'}
      </small>
    </>
  )
}

function ActionModal({ p, type, item, close }) {
  const { me } = useApp()
  const [image, setImage] = useState('')
  const artist = p.artist === me.id
  const deposit = p.status === 'accepted'
  const modal =
    type === 'book' && item
      ? 'Reschedule appointment'
      : type === 'purchase' && artist
        ? 'Record purchase'
        : names[type]
  const data = { id: p.id, image }
  if (type === 'pay') data.purpose = deposit ? 'deposit' : 'balance'
  if (['book', 'session', 'cancelAppointment'].includes(type)) data.appointment = item?.id
  if (type === 'correct') data.entry = item.id
  if (type === 'purchase') data.offer = item?.id
  if (type === 'shareDraft') data.material = item.id
  const needsNote = ['correct', 'adjust', 'aftercare', 'note'].includes(type) || (type === 'purchase' && artist)
  const showNote = !['pay', 'book', 'shareDraft'].includes(type) && (type !== 'purchase' || artist)
  const warning = {
    cancel:
      'This closes the project and cancels scheduled appointments. Payments are not automatically refunded and flash stays claimed.',
    cancelAppointment: 'Only this appointment will be cancelled. The project stays active.',
    complete:
      'Close the project and share the final artwork with the collector. Both of you can still add healed photos.',
    note: 'Only you can see this note. It will not appear in the shared timeline.',
    shareDraft: 'The collector will see this image and its caption. It will not be posted publicly.',
    decline: 'This will close the consultation and notify the collector.',
    correct: 'Adds an opposite entry to the ledger. The original stays visible. No real refund is issued.',
  }[type]
  return (
    <Modal title={modal} onClose={close}>
      <div className="pj-root">
        <Form
          type={type}
          data={data}
          done={close}
          submit={
            type === 'pay'
              ? `Pay ${money(deposit ? p.deposit : p.price - p.paid)} · test`
              : type === 'session'
                ? 'Save session & update bank'
                : modal
          }
        >
          <strong>{p.title}</strong>
          {warning && <p className="muted">{warning}</p>}
          {type === 'accept' && <Quote p={p} />}
          {type === 'book' && <BookingFields item={item} />}
          {type === 'session' && <SessionFields item={item} p={p} />}
          {type === 'pay' && (
            <TestPayment
              amount={deposit ? p.deposit : p.price - p.paid}
              label={deposit ? 'Booking deposit' : 'Remaining balance'}
            />
          )}
          {['purchase', 'offer'].includes(type) && (
            <BlockFields p={p} artist={artist} item={item} offer={type === 'offer'} />
          )}
          {type === 'adjust' && (
            <label>
              Change in minutes
              <input
                name="minutes"
                type="number"
                min={-Math.min(p.balance, 6000)}
                max="6000"
                required
                placeholder="e.g. 30 or −15"
              />
            </label>
          )}
          {type === 'correct' && (
            <div className="between">
              <b>{records[item.kind]}</b>
              {signed(-item.minutes)} {item.amount ? `· −${money(item.amount)}` : ''}
            </div>
          )}
          {type === 'material' && (
            <label>
              Image type
              <select name="kind" defaultValue={item?.kind || (artist ? 'revision' : 'reference')}>
                {Object.entries(kinds)
                  .filter(([k]) => artist || k === 'reference' || k === 'healed')
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {['material', 'session', 'complete'].includes(type) && (
            <Upload
              value={image}
              onChange={setImage}
              label={
                type === 'session' ? 'Progress photo' : type === 'complete' ? 'Completed artwork' : 'Upload image'
              }
            />
          )}
          {showNote && (
            <label>
              {type === 'aftercare'
                ? 'Care instructions'
                : type === 'material'
                  ? 'Caption'
                  : ['adjust', 'correct'].includes(type)
                    ? 'Reason for change'
                    : type === 'note'
                      ? 'Private note'
                      : 'Shared note'}
              <textarea
                name="note"
                rows={type === 'aftercare' ? 6 : 3}
                required={needsNote}
                placeholder={needsNote ? '' : 'Optional'}
                maxLength={type === 'session' ? 2000 : 3000}
              />
            </label>
          )}
          {artist && type === 'material' && (
            <label className="pj-check">
              <input type="checkbox" name="private" defaultChecked />
              Keep as a private draft
            </label>
          )}
        </Form>
      </div>
    </Modal>
  )
}

function Open({ show, type, item, children, icon: Icon, style = 'ghost small' }) {
  return (
    <button type="button" onClick={() => show(type, item)} className={`btn ${style}`}>
      {Icon && <Icon size={16} />}
      {children || names[type]}
    </button>
  )
}

function Appointment({ p, item, show, link = false }) {
  const { me } = useApp()
  const when = new Date(item.start)
  return (
    <div className="pj-appointment">
      <div className="pj-date">
        <span>{when.toLocaleString('en-US', { month: 'short' })}</span>
        <b>{when.getDate()}</b>
      </div>
      <div className="stack pj-tight">
        {link &&
          (me.role === 'studio' ? (
            <strong>{p.title}</strong>
          ) : (
            <LinkButton to={`project/${p.id}`} className="row">
              <strong>{p.title}</strong>
              <ArrowUpRight size={15} />
            </LinkButton>
          ))}
        <b>
          {date(item.start, true)} · {duration(item.minutes)}
        </b>
        {item.note && <p className="muted">{item.note}</p>}
        {item.status === 'scheduled' ? (
          <div className="row pj-wrap">
            {me.id === p.artist && (
              <Open show={show} type="session" item={item} style="primary small">
                Finish session
              </Open>
            )}
            <Open show={show} type="book" item={item}>
              Reschedule
            </Open>
            <Open show={show} type="cancelAppointment" item={item}>
              Cancel
            </Open>
          </div>
        ) : (
          <small>
            {item.status === 'completed' ? 'Completed' : `Cancelled${item.reason ? ` · ${item.reason}` : ''}`}
          </small>
        )}
      </div>
    </div>
  )
}

function Bank({ p, show }) {
  const { me, page } = useApp()
  const artist = p.artist === me.id
  const active = p.status === 'active'
  const reversed = new Set(p.ledger.map((e) => e.reverses).filter(Boolean))
  const sum = (kind) =>
    Math.abs(
      p.ledger.reduce((sum, item) => sum + (item.kind === kind && !reversed.has(item.id) ? item.minutes : 0), 0),
    )
  const bought = sum('purchase')
  const used = sum('session')
  return (
    <div className="stack">
      <div className="panel stack">
        <div className="between pj-wrap">
          <h2>{page === 'bank' ? p.title : 'Hour Bank'}</h2>
          <span className="eyebrow">{money(p.rate)} / hour</span>
        </div>
        <Metrics
          items={[
            ['Purchased', duration(bought)],
            ['Used', duration(used)],
            ['Remaining', duration(p.balance)],
          ]}
        />
        <progress className="pj-meter" aria-label="Hours used" max={Math.max(used + p.balance, 1)} value={used} />
        {p.balance !== bought - used && <small>Net adjustments: {signed(p.balance - bought + used)}</small>}
        {active && (
          <div className="row pj-wrap">
            {(artist || p.rate > 0) && (
              <Open show={show} type="purchase" style="primary" icon={Plus}>
                {artist ? 'Record purchase' : 'Buy hours'}
              </Open>
            )}
            {artist && (
              <>
                <Open show={show} type="offer" style="ghost" />
                <Open show={show} type="adjust" style="ghost" />
              </>
            )}
          </div>
        )}
        {active &&
          p.offers
            .filter((o) => o.status === 'open')
            .map((o) => (
              <div key={o.id} className="pj-line between pj-wrap">
                <div>
                  <strong>
                    {duration(o.minutes)} · {money(o.amount)}
                  </strong>
                  <small>{o.note || 'Hour block offer'}</small>
                </div>
                {artist ? (
                  <small>Offered to client</small>
                ) : (
                  <Open show={show} type="purchase" item={o} style="primary small">
                    Buy block
                  </Open>
                )}
              </div>
            ))}
      </div>
      <div className="panel stack">
        <h2>Transaction history</h2>
        {!p.ledger.length && <Empty icon={ReceiptText} title="No transactions yet" />}
        {[...p.ledger].reverse().map((item) => {
          const original = item.reverses && p.ledger.find((e) => e.id === item.reverses)
          return (
            <div className="pj-line pj-entry" key={item.id}>
              <div>
                <b>
                  {records[item.kind]}
                  {reversed.has(item.id) && ' · reversed'}
                </b>
                <small>
                  {date(item.created, true)} · {item.author === p.artist ? 'Artist' : 'Collector'}
                </small>
                {original && (
                  <small>
                    Reverses {records[original.kind].toLowerCase()} from {date(original.created, true)}
                  </small>
                )}
                <p className="muted">{item.note}</p>
              </div>
              <div className="pj-end">
                {item.minutes !== 0 && <strong>{signed(item.minutes)}</strong>}
                {item.amount !== 0 && (
                  <span>
                    {item.amount < 0 && '−'}
                    {money(Math.abs(item.amount))}
                  </span>
                )}
                {artist && active && item.minutes !== 0 && !original && !reversed.has(item.id) && (
                  <Open show={show} type="correct" item={item} icon={RotateCcw}>
                    Reverse
                  </Open>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Aftercare({ p, show }) {
  const { me, page } = useApp()
  return (
    <div className="panel stack">
      <div className="between pj-wrap">
        <h2>{page === 'aftercare' ? p.title : 'Aftercare'}</h2>
        {p.artist === me.id && <Open show={show} type="aftercare" icon={Plus} />}
        {p.collector === me.id && (
          <Open show={show} type="material" item={{ kind: 'healed' }} icon={ImagePlus}>
            Add healed photo
          </Open>
        )}
      </div>
      {!p.aftercare.length && (
        <Empty icon={HeartPulse} title="No instructions shared yet">
          <p className="muted">Personal care instructions from the artist will appear here.</p>
        </Empty>
      )}
      {[...p.aftercare].reverse().map((item) => (
        <div key={item.id} className="pj-line stack pj-tight">
          <small>{date(item.created)}</small>
          <p>{item.note}</p>
        </div>
      ))}
      <small>Contact a healthcare professional if you suspect infection or have medical concerns.</small>
    </div>
  )
}

function Artwork({ p, show }) {
  const { me } = useApp()
  const [zoom, setZoom] = useState(null)
  const images = [...p.materials].reverse()
  return (
    <div className="panel stack">
      <div className="between pj-wrap">
        <h2>Project images</h2>
        <Open show={show} type="material" icon={ImagePlus} style="primary small" />
      </div>
      <small>Shared only with the project participants. Private drafts are visible to the artist alone.</small>
      {!images.length && <Empty icon={Images} title="No images added yet" />}
      <div className="pj-art">
        {images.map((item) => (
          <div className="stack pj-tight" key={item.id}>
            <button onClick={() => setZoom(item)}>
              <img src={item.image} alt={kinds[item.kind]} />
            </button>
            <strong>{kinds[item.kind]}</strong>
            <small>{date(item.created)}</small>
            {item.note && <p>{item.note}</p>}
            {item.private ? (
              <>
                <small className="row">
                  <LockKeyhole size={14} />
                  Private draft
                </small>
                <Open show={show} type="shareDraft" item={item} />
              </>
            ) : (
              item.author === me.id &&
              ['work', 'progress', 'healed'].includes(item.kind) &&
              item.image.startsWith('/api/media/') && (
                <LinkButton to={`create/${p.id}~${item.id}`} className="btn ghost small">
                  Create post
                  <ArrowUpRight size={14} />
                </LinkButton>
              )
            )}
          </div>
        ))}
      </div>
      {zoom && (
        <Modal title={kinds[zoom.kind]} onClose={() => setZoom(null)}>
          <img className="pj-zoom" src={zoom.image} alt={zoom.note || kinds[zoom.kind]} />
        </Modal>
      )}
    </div>
  )
}

function Conversation({ p }) {
  const { me, s } = useApp()
  const [note, setNote] = useState('')
  const [image, setImage] = useState('')
  const messages = s.messages.filter((m) => m.project === p.id)
  return (
    <div className="panel stack">
      <h2>Project conversation</h2>
      {messages.map((m) => (
        <div key={m.id} className={`pj-message${m.from === me.id ? ' pj-own' : ''}`}>
          <small>
            {s.users.find((u) => u.id === m.from)?.name} · {date(m.created, true)}
          </small>
          {m.image && <img src={m.image} alt="Message attachment" />}
          <p>{m.text}</p>
        </div>
      ))}
      <Form
        type="message"
        data={{ id: p.id, image }}
        done={() => {
          setNote('')
          setImage('')
        }}
        submit="Send message"
        icon={Send}
      >
        <label>
          Message
          <textarea
            rows={3}
            name="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={3000}
            required
          />
        </label>
        <Upload label="Attach image" value={image} onChange={setImage} />
      </Form>
    </div>
  )
}

function Overview({ p, show }) {
  const { me, s } = useApp()
  const [zoom, setZoom] = useState(null)
  const stages = p.materials.filter(
    (m) => !m.private && ['revision', 'progress', 'work', 'healed'].includes(m.kind),
  )
  const artist = p.artist === me.id
  const active = p.status === 'active'
  const scheduled = p.appointments
    .filter((item) => item.status === 'scheduled')
    .sort((a, b) => a.start.localeCompare(b.start))
  const cancelled = p.appointments.filter((item) => item.status === 'cancelled')
  return (
    <>
      <div className="panel stack">
        <h2>{p.status === 'requested' ? 'Consultation request' : 'Design concept'}</h2>
        {p.description && <p>{p.description}</p>}
        {stages.length > 0 && (
          <div className="pj-stages">
            {stages.map((item) => (
              <button type="button" key={item.id} onClick={() => setZoom(item)}>
                <img src={item.image} alt={kinds[item.kind]} />
                <small>{date(item.created)}</small>
              </button>
            ))}
          </div>
        )}
        {zoom && (
          <Modal title={kinds[zoom.kind]} onClose={() => setZoom(null)}>
            <img className="pj-zoom" src={zoom.image} alt={zoom.note || kinds[zoom.kind]} />
            <p>{zoom.note}</p>
          </Modal>
        )}
        <div className="pj-spec">
          {[
            ['Placement', p.placement],
            ['Size', p.size],
            ['Style', p.style],
            ['Budget', p.budget ? money(p.budget) : ''],
            ['Availability', p.availability],
          ].map(([label, value]) =>
            value ? (
              <div key={label}>
                <small>{label}</small>
                {value}
              </div>
            ) : null,
          )}
        </div>
        {p.post && (
          <LinkButton to={`post/${p.post}`} className="row muted">
            View original flash
            <ArrowUpRight size={14} />
          </LinkButton>
        )}
      </div>
      {(active || p.appointments.length > 0 || p.sessions.length > 0) && (
        <div className="panel stack">
          <div className="between pj-wrap">
            <h2>Sessions</h2>
            {active && artist && (
              <Open type="session" show={show} icon={Plus}>
                Record unscheduled session
              </Open>
            )}
          </div>
          {!scheduled.length && !p.sessions.length && (
            <p className="muted">Book your first appointment to begin the session timeline.</p>
          )}
          {scheduled.map((item) => (
            <Appointment key={item.id} item={item} p={p} show={show} />
          ))}
          {[...p.sessions].reverse().map((item, i) => {
            const appt = p.appointments.find((a) => a.id === item.appointment)
            return (
              <div className="pj-line pj-session" key={item.id}>
                {item.image ? <img src={item.image} alt="Session progress" /> : <CircleCheck size={22} />}
                <div className="stack pj-tight">
                  <b>
                    Session {p.sessions.length - i} · {duration(item.minutes)}
                  </b>
                  <small>{date(item.created)} · Completed</small>
                  {appt && <small>Booked for {date(appt.start, true)}</small>}
                  <p>{item.note}</p>
                </div>
              </div>
            )
          })}
          {cancelled.length > 0 && (
            <details>
              <summary>Cancelled & rescheduled ({cancelled.length})</summary>
              {cancelled.map((item) => (
                <Appointment key={item.id} item={item} p={p} show={show} />
              ))}
            </details>
          )}
        </div>
      )}
      <div className="panel stack">
        <h2>Project timeline</h2>
        <div className="pj-timeline">
          {[...p.timeline].reverse().map((t) => (
            <div key={t.id}>
              <b>{t.title}</b>
              <small>
                {date(t.created, true)} · {s.users.find((u) => u.id === t.author)?.name}
              </small>
              {t.note && <p>{t.note}</p>}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

function Detail({ p, show }) {
  const { me } = useApp()
  const [tab, setTab] = useState('Overview')
  const artist = p.artist === me.id
  const active = p.status === 'active'
  const accepted = p.status === 'accepted'
  const requested = p.status === 'requested'
  const finished = p.status === 'completed'
  const next = nextAppointment(p)
  const tabs = [
    'Overview',
    'Images',
    'Messages',
    'Hour Bank',
    ...(active || finished ? ['Aftercare'] : []),
    ...(artist ? ['Private notes'] : []),
  ]
  const current = tabs.includes(tab) ? tab : 'Overview'
  const due = Math.max(0, p.price - p.paid)
  return (
    <>
      <LinkButton to="projects" className="row muted">
        <ArrowLeft size={16} />
        All projects
      </LinkButton>
      <header className="pj-lead">
        <ProjectImage src={p.image} />
        <div className="stack pj-tight">
          <Status p={p} />
          <h1>{p.title}</h1>
          <div className="row pj-wrap">
            <Person id={p.artist} detail="Artist" />
            <Person id={p.collector} detail="Collector" />
          </div>
        </div>
        <div className="row pj-wrap pj-actions">
          {requested && artist && (
            <>
              <Open show={show} type="accept" style="primary" />
              <Open show={show} type="decline" style="ghost" />
            </>
          )}
          {accepted && !artist && (
            <Open show={show} type="pay" style="primary" icon={CreditCard}>
              Pay {money(p.deposit)} deposit
            </Open>
          )}
          {accepted && artist && <span className="muted">Awaiting {money(p.deposit)} deposit</span>}
          {requested && !artist && <span className="muted">Awaiting artist response</span>}
          {active && artist && (
            <Open show={show} type="session" item={next} icon={Check} style="primary">
              Record session
            </Open>
          )}
          {active && <Open show={show} type="book" icon={CalendarPlus} style={artist ? 'ghost' : 'primary'} />}
        </div>
      </header>
      <div className="pj-layout">
        <div className="stack">
          <div className="pj-nav">
            {tabs.map((t) => (
              <button key={t} onClick={() => setTab(t)} className={t === current ? 'pj-selected' : ''}>
                {t}
              </button>
            ))}
          </div>
          {current === 'Overview' && <Overview p={p} show={show} />}
          {current === 'Images' && <Artwork p={p} show={show} />}
          {current === 'Messages' && <Conversation p={p} />}
          {current === 'Hour Bank' && <Bank p={p} show={show} />}
          {current === 'Aftercare' && <Aftercare p={p} show={show} />}
          {current === 'Private notes' && artist && (
            <div className="panel stack">
              <div className="between pj-wrap">
                <h2>Private notes</h2>
                <Open show={show} type="note" icon={Plus}>
                  Add note
                </Open>
              </div>
              <small>
                <LockKeyhole size={13} /> Only you can see these notes.
              </small>
              {[...p.notes].reverse().map((n) => (
                <div className="pj-line" key={n.id}>
                  <small>{date(n.created, true)}</small>
                  <p>{n.note}</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <aside className="stack">
          {p.price > 0 && (
            <div className="panel stack">
              <h3>Project estimate</h3>
              <div className="between">
                <span>Time spent</span>
                <b>
                  {duration(totalMinutes(p))}
                  {p.estimated > 0 && ` / ${p.estimated}h`}
                </b>
              </div>
              <div className="between">
                <span>Total cost</span>
                <b>{money(p.price)}</b>
              </div>
              <div className="between">
                <span>Deposit {accepted ? 'due' : 'paid'}</span>
                <b>{money(p.ledger.find((e) => e.kind === 'deposit')?.amount || (accepted ? p.deposit : 0))}</b>
              </div>
              <div className="between">
                <span>Total paid</span>
                <b>{money(p.paid)}</b>
              </div>
              <div className="pj-line between">
                <b>{p.paid > p.price ? 'Above estimate' : 'Remaining'}</b>
                <b>{money(Math.abs(p.price - p.paid))}</b>
              </div>
              {!artist && due > 0 && (active || finished) && (
                <Open show={show} type="pay" icon={CreditCard} style="ghost">
                  Pay balance
                </Open>
              )}
              <button className="between pj-line" onClick={() => setTab('Hour Bank')}>
                <span className="row">
                  <Wallet size={17} />
                  Hour Bank
                </span>
                <b className="row">
                  {duration(p.balance)}
                  <ChevronRight size={16} />
                </b>
              </button>
            </div>
          )}
          <div className="panel stack">
            <button className="row" onClick={() => setTab('Messages')}>
              <MessageCircle size={17} />
              Project conversation
            </button>
            <Open show={show} type="material" icon={ImagePlus} style="ghost">
              Add project image
            </Open>
            {active && artist && <Open show={show} type="complete" style="ghost" icon={CircleCheck} />}
            {(requested || accepted || active) && <Open show={show} type="cancel" style="small ghost" />}
          </div>
        </aside>
      </div>
    </>
  )
}

function ProjectList({ projects, create }) {
  const { me, s } = useApp()
  const [filter, setFilter] = useState('All')
  const [query, setQuery] = useState('')
  const artist = me.role === 'artist'
  const groups = {
    All: Object.keys(statuses),
    'In progress': ['active'],
    Requests: ['requested', 'accepted'],
    Closed: ['completed', 'cancelled', 'declined'],
  }
  const matches = projects.filter((p) => {
    const user = s.users.find((u) => u.id === (artist ? p.collector : p.artist))
    return (
      groups[filter].includes(p.status) &&
      `${p.title} ${p.placement} ${user?.name}`.toLowerCase().includes(query.trim().toLowerCase())
    )
  })
  return (
    <>
      <div className="between pj-wrap">
        <h1>Projects</h1>
        {artist ? (
          <button className="btn primary" onClick={create}>
            <Plus size={16} />
            New project
          </button>
        ) : (
          <LinkButton to="discover" className="btn primary">
            Find an artist
            <ArrowUpRight size={16} />
          </LinkButton>
        )}
      </div>
      <div className="between pj-wrap">
        <div className="pj-filters">
          {Object.keys(groups).map((key) => (
            <button key={key} className={filter === key ? 'pj-selected' : ''} onClick={() => setFilter(key)}>
              {key}
            </button>
          ))}
        </div>
        <input
          className="pj-search"
          type="search"
          aria-label="Search projects"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={artist ? 'Project or client' : 'Project or artist'}
        />
      </div>
      <div className="pj-cards">
        {matches.map((p) => {
          const next = nextAppointment(p)
          return (
            <div className="panel pj-card" key={p.id}>
              <LinkButton to={`project/${p.id}`} className="pj-thumb">
                <ProjectImage src={p.image} />
                <Status p={p} />
              </LinkButton>
              <div className="stack">
                <LinkButton to={`project/${p.id}`} className="between pj-title">
                  <h2>{p.title}</h2>
                  <ChevronRight size={18} />
                </LinkButton>
                <Person
                  id={artist ? p.collector : p.artist}
                  detail={[p.placement, p.style].filter(Boolean).join(' · ')}
                />
                <div className="pj-line row">
                  <CalendarDays size={16} />
                  {next
                    ? date(next.start, true)
                    : p.status === 'active'
                      ? 'No upcoming appointments'
                      : date(p.updated)}
                </div>
                {p.price > 0 && (
                  <div className="between muted">
                    <span>
                      {p.sessions.length} {p.sessions.length === 1 ? 'session' : 'sessions'}
                    </span>
                    <span>{duration(totalMinutes(p))} logged</span>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {!matches.length && (
        <Empty title={projects.length ? 'No matching projects' : 'No projects yet'}>
          {!artist && <LinkButton to="flash">Browse flash</LinkButton>}
        </Empty>
      )}
    </>
  )
}

function Month({ rows, selected, onSelect }) {
  const [month, change] = useState(() => new Date(rows[0]?.item.start || Date.now()))
  const year = month.getFullYear(),
    index = month.getMonth()
  const first = new Date(year, index, 1)
  const days = new Date(year, index + 1, 0).getDate()
  const today = new Date().toDateString()
  const move = (step) => {
    change(new Date(year, index + step, 1))
    onSelect('')
  }
  return (
    <div className="panel pj-month">
      <div className="between">
        <button className="icon-btn" aria-label="Previous month" onClick={() => move(-1)}>
          <ChevronLeft size={18} />
        </button>
        <h3>{month.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</h3>
        <button className="icon-btn" aria-label="Next month" onClick={() => move(1)}>
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="pj-month-grid">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label) => (
          <small key={label}>{label}</small>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = new Date(year, index, i + 1).toDateString()
          const count = rows.filter((r) => new Date(r.item.start).toDateString() === day).length
          return (
            <button
              key={day}
              aria-label={`${day}, ${count} appointments`}
              aria-current={today === day ? 'date' : undefined}
              aria-pressed={selected === day}
              style={{ gridColumnStart: i === 0 ? first.getDay() + 1 : undefined }}
              onClick={() => onSelect(day === selected ? '' : day)}
            >
              {i + 1}
              {count > 0 && <i />}
            </button>
          )
        })}
      </div>
      {selected && (
        <div className="between">
          <span>{selected}</span>
          <button className="text-link" onClick={() => onSelect('')}>
            Show all dates
          </button>
        </div>
      )}
    </div>
  )
}

function Schedule({ projects, open }) {
  const { me } = useApp()
  const studio = me.role === 'studio'
  const [history, setHistory] = useState(false)
  const [booking, setBooking] = useState('')
  const [day, selectDay] = useState('')
  const active = projects.filter((p) => p.status === 'active')
  const selected = active.find((p) => p.id === booking) || active[0]
  const appointments = projects
    .flatMap((p) => p.appointments.map((item) => ({ item, p })))
    .filter(({ item }) => (history ? item.status !== 'scheduled' : item.status === 'scheduled'))
    .sort((a, b) => (history ? -1 : 1) * a.item.start.localeCompare(b.item.start))
  const rows = day ? appointments.filter((r) => new Date(r.item.start).toDateString() === day) : appointments
  return (
    <>
      <div className="between pj-wrap">
        <h1>Schedule</h1>
        {!studio && (
          <div className="pj-filters">
            {['Scheduled', 'History'].map((label, i) => (
              <button
                key={label}
                className={history === !!i ? 'pj-selected' : ''}
                onClick={() => {
                  setHistory(!!i)
                  selectDay('')
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {selected && !history && (
        <div className="row pj-wrap pj-book">
          <select aria-label="Project to book" value={selected.id} onChange={(e) => setBooking(e.target.value)}>
            {active.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <button className="btn primary" onClick={() => open(selected, 'book')}>
            <CalendarPlus size={16} />
            Book appointment
          </button>
        </div>
      )}
      <Month key={String(history)} rows={appointments} selected={day} onSelect={selectDay} />
      {rows.map(({ p, item }) => (
        <div className="panel pj-schedule" key={item.id}>
          <Appointment p={p} item={item} show={(type, value) => open(p, type, value)} link />
          {!studio && <Person id={p.artist === me.id ? p.collector : p.artist} detail={p.placement} />}
        </div>
      ))}
      {!rows.length && (
        <Empty icon={CalendarDays} title={history ? 'No past appointments' : 'Nothing scheduled'}>
          <LinkButton to={studio ? 'workspace' : 'projects'}>
            {studio ? 'Studio workspace' : 'View projects'}
          </LinkButton>
        </Empty>
      )}
    </>
  )
}

function Hub({ projects, page, open }) {
  const { me, s, id } = useApp()
  const [selection, setSelection] = useState(id)
  const bank = page === 'bank'
  const options = projects.filter(
    (p) =>
      ['active', 'completed'].includes(p.status) || (bank && p.ledger.length) || (!bank && p.aftercare.length),
  )
  const p = options.find((p) => p.id === selection) || options[0]
  const show = (type, item) => open(p, type, item)
  return (
    <>
      <h1>{bank ? 'Hour Bank' : 'Aftercare'}</h1>
      {!p ? (
        <Empty icon={bank ? Hourglass : HeartPulse} title="No active projects">
          <LinkButton to="projects">View projects</LinkButton>
        </Empty>
      ) : (
        <div className="pj-hub">
          <div className="stack">
            <label>
              Project
              <select value={p.id} onChange={(e) => setSelection(e.target.value)}>
                {options.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title} ·{' '}
                    {
                      s.users.find((u) => u.id === (me.id === project.artist ? project.collector : project.artist))
                        ?.name
                    }
                  </option>
                ))}
              </select>
            </label>
            <div className="panel stack">
              <Person id={me.id === p.artist ? p.collector : p.artist} detail={p.placement} />
              <LinkButton to={`project/${p.id}`}>
                Open project
                <ArrowUpRight size={16} />
              </LinkButton>
            </div>
          </div>
          {bank ? <Bank p={p} show={show} /> : <Aftercare p={p} show={show} />}
        </div>
      )}
    </>
  )
}

function Screen() {
  const { page, id, me, s, go } = useApp()
  const [modal, setModal] = useState(null)
  const studio = me.role === 'studio'
  const name = (userId) => s.users.find((u) => u.id === userId)?.name
  const projects = studio
    ? s.business.bookable.map((p) => ({
        ...p,
        status: 'active',
        title: `${name(p.client)} with ${name(p.artist)} · ${p.id.slice(0, 8)}`,
        appointments: s.business.bookings
          .filter((a) => a.project === p.id)
          .map((a) => ({ ...a, status: 'scheduled' })),
      }))
    : [...s.projects].sort((a, b) => b.updated.localeCompare(a.updated))
  const current = projects.find((p) => p.id === id)
  const open = (p, type, item) => setModal({ project: p.id, type, item })
  const selected = modal && projects.find((p) => p.id === modal.project)
  if (studio && page !== 'schedule')
    return (
      <Empty title="Projects are private to artists and collectors">
        <LinkButton to="workspace">Studio workspace</LinkButton>
      </Empty>
    )
  if (page === 'claim') return <Claim />
  if (page === 'consult') return <Intake />
  if (page === 'projects' && id === 'new' && me.role === 'artist') return <Intake manual />
  return (
    <>
      {page !== 'project' && !studio && <Nav page={page} />}
      {page === 'projects' && <ProjectList projects={projects} create={() => go('projects/new')} />}
      {page === 'project' &&
        (current ? (
          <Detail p={current} show={(type, item) => open(current, type, item)} />
        ) : (
          <Empty title="Project unavailable">
            <LinkButton to="projects">All projects</LinkButton>
          </Empty>
        ))}
      {page === 'schedule' && <Schedule projects={projects} open={open} />}
      {['bank', 'aftercare'].includes(page) && <Hub page={page} projects={projects} open={open} />}
      {selected && <ActionModal p={selected} {...modal} close={() => setModal(null)} />}
    </>
  )
}

export default function Projects() {
  const { page, id, me } = useApp()
  return (
    <div className="pj-root stack">
      <Screen key={`${me.id}/${page}/${id}`} />
    </div>
  )
}
