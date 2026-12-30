'use client'

import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CalendarPlus,
  Check,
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
import { useApp, Avatar, Upload, Modal, BpImg } from './ui'
import { Attachment } from './ArtworkViewer'
import { artworkPNG } from './images.mjs'
import { exportFile, hasBridge, shareImage } from './platform.mjs'
import { AddToCalendar } from './scheduling/shared'
import { BookingDialog } from './Scheduling'
import { ProjectShowcase } from './Community'
import { ProjectDocuments } from './finance/commercial/index'
import { ProjectPayments, FlashCheckout, ProjectCheckout } from './payments/Payments'
import SessionCheckout, { PaymentMethod } from './SessionCheckout'
import { projectFinance, formatCents, prorate, toCents } from '../lib/finance.mjs'
import './projects.css'

const money = (n) => formatCents(toCents(n))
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
const nextAppointment = (p) =>
  p.appointments
    .filter((a) => a.status === 'scheduled' && a.kind !== 'consult')
    .sort((a, b) => a.start.localeCompare(b.start))[0]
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
  tip: 'Tip',
  refund: 'Refund',
  completion: 'Completion',
}
const names = {
  accept: 'Accept consultation',
  decline: 'Decline request',
  cancel: 'Cancel project',
  pay: 'Test checkout',
  book: 'Book appointment',
  cancelAppointment: 'Cancel appointment',
  session: 'Record session',
  collect: 'Record payment',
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
    <BpImg className="pj-cover" src={src} alt="" />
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

function Form({ type, data, done, children, submit, icon: Icon = Check }) {
  const { act } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const guard = useRef(false)
  const checkoutIntent = useRef(crypto.randomUUID())
  async function send(e) {
    e.preventDefault()
    if (guard.current) return
    const invalid = e.currentTarget.querySelector('.pj-checkout [role=alert]')
    if (invalid) return invalid.scrollIntoView({ block: 'center' })
    if (e.currentTarget.querySelector('.upload input:disabled'))
      return setError('Wait for the photo to finish uploading.')
    setError('')
    guard.current = true
    setBusy(true)
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    for (const key of [
      'amount',
      'minutes',
      'used',
      'estimated',
      'price',
      'deposit',
      'budget',
      'chargeCents',
      'paymentCents',
      'tipCents',
      'depositAppliedCents',
      'nextMinutes',
      'ledgerSize',
    ]) {
      if (key in fields) fields[key] = Number(fields[key])
    }
    if (fields.nextStart) fields.nextStart = new Date(fields.nextStart).toISOString()
    for (const key of ['private', 'finish', 'receipt']) if (fields[key]) fields[key] = true
    try {
      const result = await act(`project.${type}`, {
        ...fields,
        ...data,
        checkoutIntent: checkoutIntent.current,
      }, setError)
      if (result) {
        checkoutIntent.current = crypto.randomUUID()
        done(result)
      }
    } finally {
      guard.current = false
      setBusy(false)
    }
  }
  return (
    <form className="stack pj-form" onSubmit={send}>
      {children}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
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
            step=".01"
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
          <input
            name="deposit"
            type="number"
            step=".01"
            min="0"
            max={price || 1000000}
            defaultValue="0"
            required
          />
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
          {me.role !== 'collector'
            ? 'Collectors can request a consultation.'
            : 'This artist’s books are closed.'}
        </p>
        <LinkButton to="discover">Discover artists</LinkButton>
      </Empty>
    )
  return (
    <div className={manual ? 'pj-intake' : 'pj-intake pj-consult'}>
      <LinkButton to={manual ? 'projects' : `profile/${artist.id}`} className="row muted">
        <ArrowLeft size={16} />
        {manual ? 'Projects' : 'Artist profile'}
      </LinkButton>
      <h1>{manual ? 'New project' : 'Request a consultation'}</h1>
      <div className="panel stack">
        {!manual && (
          <aside className="stack pj-consult-artist">
            <Person
              id={id}
              detail={[artist.location, artist.rate && `${money(artist.rate)}/hour`]
                .filter(Boolean)
                .join(' · ')}
              size={50}
            />
            {artist.policies && (
              <details>
                <summary>Booking policies</summary>
                <p>{artist.policies}</p>
              </details>
            )}
          </aside>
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
                  .filter((u) => u.role === 'collector' && !u.unavailable)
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
                <input type="number" name="budget" inputMode="decimal" min="0" step=".01" max="1000000" placeholder="Optional" />
              </label>
            )}
          </div>
          <label>
            Availability
            <input name="availability" placeholder="Weekday afternoons" maxLength={500} />
          </label>
          <Upload value={image} onChange={setImage} purpose="artwork" label="Reference image" />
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
            {post.exclusive
              ? 'Exclusive · 1 of 1'
              : limit
                ? `Limited edition · ${left} left`
                : 'Repeatable flash'}
          </span>
          <h1>{post.title}</h1>
          <Person id={post.author} detail="Artist" />
          <div className="panel">
            <FlashCheckout post={post} />
          </div>
        </div>
      </div>
    </>
  )
}

function BlockFields({ p, offer }) {
  const remaining = projectFinance(p).balanceCents
  const [hours, setHours] = useState(
    Math.max(0.25, Math.min(2, Math.floor((remaining * 4) / toCents(p.rate)) / 4)),
  )
  const amount = Math.min(remaining, prorate(toCents(p.rate), Math.max(0, Math.round(hours * 60)), 60)) / 100
  return (
    <>
      <small>Blocks count toward the quote and cannot exceed the remaining {formatCents(remaining)}.</small>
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
      <label>
        {offer ? 'Offer price' : 'Amount received'} ($)
        <input
          name="amount"
          type="number"
          min=".01"
          step=".01"
          max={remaining / 100}
          key={amount}
          defaultValue={amount || ''}
          required
        />
      </label>
      {!offer && <PaymentMethod />}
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
  if (type === 'book') return <BookingDialog project={p} item={item} onClose={close} />
  if (!artist && ['pay', 'purchase'].includes(type))
    return (
      <Modal title={names[type]} onClose={close}>
        <ProjectCheckout
          project={p}
          purpose={type === 'purchase' ? 'hours' : deposit ? 'deposit' : 'final'}
          offer={item}
          onDone={close}
        />
      </Modal>
    )
  const modal = type === 'purchase' ? 'Record purchase' : names[type]
  const data = { id: p.id, image }
  if (['collect', 'session', 'cancelAppointment'].includes(type)) data.appointment = item?.id
  if (type === 'correct') data.entry = item.id
  if (type === 'purchase') data.offer = item?.id
  if (type === 'shareDraft') data.material = item.id
  const needsNote =
    ['correct', 'adjust', 'aftercare', 'note'].includes(type) || (type === 'purchase' && artist)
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
          submit={type === 'session' ? 'Save session & update bank' : modal}
        >
          <strong>{p.title}</strong>
          {warning && <p className="muted">{warning}</p>}
          {type === 'accept' && <Quote p={p} />}
          {['session', 'collect', 'complete'].includes(type) && (
            <SessionCheckout project={p} item={item} type={type} />
          )}
          {['purchase', 'offer'].includes(type) && <BlockFields p={p} offer={type === 'offer'} />}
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
              purpose={type === 'material' || type === 'complete' ? 'artwork' : undefined}
              label={
                type === 'session'
                  ? 'Progress photo'
                  : type === 'complete'
                    ? 'Completed artwork'
                    : 'Upload image'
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

function Appointment({ p, item, show }) {
  const { me } = useApp()
  const when = new Date(item.start)
  return (
    <div className="pj-appointment">
      <div className="pj-date">
        <span>{when.toLocaleString('en-US', { month: 'short' })}</span>
        <b>{when.getDate()}</b>
      </div>
      <div className="stack pj-tight">
        {item.kind === 'consult' && <span className="eyebrow">Consultation</span>}
        <b>
          {date(item.start, true)} · {duration(item.minutes)}
        </b>
        {item.note && <p className="muted">{item.note}</p>}
        {item.status === 'scheduled' ? (
          <div className="row pj-wrap">
            <AddToCalendar item={item} />
            {me.id === p.artist && p.status === 'active' && item.kind !== 'consult' && (
              <Open show={show} type="session" item={item} style="primary small">
                Finish session
              </Open>
            )}
            {me.id === p.artist && p.status === 'active' && <Open show={show} type="collect" item={item} />}
            {item.kind === 'consult' && (
              <LinkButton to="schedule" className="btn ghost small">
                Calendar
              </LinkButton>
            )}
            <Open show={show} type="book" item={item}>
              Reschedule
            </Open>
            <Open show={show} type="cancelAppointment" item={item}>
              Cancel
            </Open>
          </div>
        ) : item.status === 'pending' ? (
          <LinkButton to="schedule" className="text-link">
            Pending approval · View calendar
          </LinkButton>
        ) : (
          <small>
            {item.status === 'completed'
              ? 'Completed'
              : item.status === 'no-show'
                ? 'No-show'
                : `Cancelled${item.reason ? ` · ${item.reason}` : ''}`}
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
      p.ledger.reduce(
        (sum, item) => sum + (item.kind === kind && !reversed.has(item.id) ? item.minutes : 0),
        0,
      ),
    )
  const bought = sum('purchase')
  const used = sum('session')
  const { balanceCents, bankCents } = projectFinance(p)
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
        <progress
          className="pj-meter"
          aria-label="Hours used"
          max={Math.max(used + p.balance, 1)}
          value={used}
        />
        <small>
          {formatCents(bankCents)} in unused time.{' '}
          {active &&
            (balanceCents
              ? `A new block can’t exceed the remaining ${formatCents(balanceCents)} on this project.`
              : 'No project balance remains for another block.')}
        </small>
        {p.balance !== bought - used && <small>Net adjustments: {signed(p.balance - bought + used)}</small>}
        {active && (
          <div className="row pj-wrap">
            {balanceCents > 0 &&
              (artist || (p.rate > 0 && balanceCents >= prorate(toCents(p.rate), 15, 60))) && (
                <Open show={show} type="purchase" style="primary" icon={Plus}>
                  {artist ? 'Record purchase' : 'Buy hours'}
                </Open>
              )}
            {artist && (
              <>
                {balanceCents > 0 && <Open show={show} type="offer" style="ghost" />}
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
                {toCents(o.amount) > balanceCents ? (
                  <small>Above remaining balance</small>
                ) : artist ? (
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
                {item.cashCents !== 0 && <span>{formatCents(item.cashCents)}</span>}
                {item.tipCents !== 0 && <small>Incl. {formatCents(item.tipCents)} tip</small>}
                {artist &&
                  active &&
                  !item.managed &&
                  ['purchase', 'adjustment', 'session'].includes(item.kind) &&
                  item.minutes !== 0 &&
                  !original &&
                  !reversed.has(item.id) && (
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

function ArtworkPreview({ item, close, caption }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [size, setSize] = useState('')
  async function save(action) {
    setError('')
    setBusy(true)
    try {
      await action(await artworkPNG(item.image))
    } catch (error) {
      if (error.name !== 'AbortError') setError(error.name === 'NotAllowedError'
        ? 'Sharing is unavailable. Save the PNG and share from Files.'
        : error.message || 'Could not export the image. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return <Modal title={kinds[item.kind]} onClose={close}>
    <BpImg className="pj-zoom" src={item.image} alt={item.note || kinds[item.kind]}
      onLoad={({ currentTarget }) => setSize(`${currentTarget.naturalWidth} × ${currentTarget.naturalHeight} px`)} />
    {caption && <p>{item.note}</p>}
    <div className="row pj-wrap">
      <button type="button" className="btn ghost small" disabled={busy} onClick={() => save(exportFile)}>Save PNG</button>
      {(hasBridge() || globalThis.navigator?.canShare) &&
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => save(shareImage)}>Share PNG</button>}
      <small>{size}</small>
    </div>
    <small>Import the PNG in Procreate. Saved copies are outside project privacy controls.</small>
    {error && <p role="alert" className="error">{error}</p>}
  </Modal>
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
      <small>
        Shared only with the project participants. Private drafts are visible to the artist alone.
      </small>
      {!images.length && <Empty icon={Images} title="No images added yet" />}
      <div className="pj-art">
        {images.map((item) => (
          <div className="stack pj-tight" key={item.id}>
            <button onClick={() => setZoom(item)}>
              <BpImg src={item.image} alt={kinds[item.kind]} />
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
            ) : null}
          </div>
        ))}
      </div>
      {zoom && <ArtworkPreview item={zoom} close={() => setZoom(null)} />}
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
          {m.image && <Attachment src={m.image} />}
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
    .filter((item) => ['pending', 'scheduled'].includes(item.status))
    .sort((a, b) => a.start.localeCompare(b.start))
  const cancelled = p.appointments.filter((item) => ['cancelled', 'no-show'].includes(item.status))
  return (
    <>
      <div className="panel stack">
        <h2>{p.status === 'requested' ? 'Consultation request' : 'Design concept'}</h2>
        {p.description && <p>{p.description}</p>}
        {stages.length > 0 && (
          <div className="pj-stages">
            {stages.map((item) => (
              <button type="button" key={item.id} onClick={() => setZoom(item)}>
                <BpImg src={item.image} alt={kinds[item.kind]} />
                <small>{date(item.created)}</small>
              </button>
            ))}
          </div>
        )}
        {zoom && <ArtworkPreview item={zoom} close={() => setZoom(null)} caption />}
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
                {item.image ? <BpImg src={item.image} alt="Session progress" /> : <CircleCheck size={22} />}
                <div className="stack pj-tight">
                  <b>
                    Session {p.sessions.length - i} · {duration(item.minutes)}
                  </b>
                  <small>{date(item.created)} · Completed</small>
                  {appt && <small>Booked for {date(appt.start, true)}</small>}
                  {item.checkout && (
                    <small>
                      {formatCents(item.checkout.chargeCents)} service ·{' '}
                      {formatCents(item.checkout.paymentCents + item.checkout.tipCents)} received at checkout
                    </small>
                  )}
                  <p>{item.note}</p>
                </div>
              </div>
            )
          })}
          {cancelled.length > 0 && (
            <details>
              <summary>Cancelled, missed & rescheduled ({cancelled.length})</summary>
              {cancelled.map((item) => (
                <Appointment key={item.id} item={item} p={p} show={show} />
              ))}
            </details>
          )}
        </div>
      )}
      {!!p.price && (
        <>
          <ProjectPayments project={p} />
          <ProjectDocuments project={p} />
        </>
      )}
      <ProjectShowcase project={p} />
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
  const balance = projectFinance(p)
  const due = balance.balanceCents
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
              Pay {money(balance.depositDueCents / 100)} deposit
            </Open>
          )}
          {accepted && artist && (
            <span className="muted">Awaiting {money(balance.depositDueCents / 100)} deposit</span>
          )}
          {requested && !artist && <span className="muted">Awaiting artist response</span>}
          {active && artist && (
            <Open show={show} type="session" item={next} icon={Check} style="primary">
              Record session
            </Open>
          )}
          {active && (
            <Open show={show} type="book" icon={CalendarPlus} style={artist ? 'ghost' : 'primary'} />
          )}
          {(accepted || requested) && (
            <Open show={show} type="book" icon={CalendarPlus}>
              Book consultation
            </Open>
          )}
          {artist && (accepted || active || finished) && (
            <Open show={show} type="collect" icon={CreditCard} style="ghost" />
          )}
        </div>
      </header>
      <div className="pj-layout">
        <div className="stack">
          <div className="pj-nav">
            {tabs.map((t) => (
              <button key={t} onClick={() => setTab(t)} aria-pressed={t === current} className={t === current ? 'pj-selected' : ''}>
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
                <span>Deposit {accepted ? 'due' : 'held'}</span>
                <b>{formatCents(accepted ? balance.depositDueCents : balance.depositCents)}</b>
              </div>
              <div className="between">
                <span>Paid toward price</span>
                <b>{formatCents(balance.paidCents)}</b>
              </div>
              {!!balance.tipCents && (
                <div className="between">
                  <span>Tips</span>
                  <b>{formatCents(balance.tipCents)}</b>
                </div>
              )}
              {!!balance.outstandingCents && (
                <div className="between">
                  <span>Unpaid work</span>
                  <b>{formatCents(balance.outstandingCents)}</b>
                </div>
              )}
              <div className="pj-line between">
                <b>{balance.paidCents > balance.priceCents ? 'Above estimate' : 'Remaining'}</b>
                <b>{formatCents(Math.max(balance.paidCents - balance.priceCents, due))}</b>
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

function Hub({ projects, page, open }) {
  const { me, s, id } = useApp()
  const [selection, setSelection] = useState(id)
  const bank = page === 'bank'
  const options = projects.filter(
    (p) =>
      ['active', 'completed'].includes(p.status) ||
      (bank && p.ledger.length) ||
      (!bank && p.aftercare.length),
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
                      s.users.find(
                        (u) => u.id === (me.id === project.artist ? project.collector : project.artist),
                      )?.name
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
  const projects = [...s.projects].sort((a, b) => b.updated.localeCompare(a.updated))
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
