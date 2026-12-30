'use client'

import { useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, CreditCard, FlaskConical, ReceiptText, RefreshCw } from 'lucide-react'
import { Modal, useApp } from '../ui'
import { formatCents as money, prorate, toCents } from '../../lib/finance/money.mjs'
import { purposes } from '../../lib/stripe/labels.mjs'
import './payments.css'

const status = {
  reserved: 'Reserved', processing: 'Verifying', failed: 'Declined', cancelled: 'Cancelled', expired: 'Expired',
  paid: 'Paid', partial_refund: 'Partly refunded', refunding: 'Refund pending', refunded: 'Refunded',
}
const modeName = (mode) => mode === 'stripe' ? 'Stripe test' : 'Simulation'
const date = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const pending = (p) => ['processing', 'reserved', 'refunding'].includes(p.status)
const amount = (value) => {
  try { return Math.max(0, toCents(value)) } catch { return 0 }
}

function usePayment() {
  const { act, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  async function submit(action, fields, confirm = false) {
    if (active.current) return
    active.current = true
    setBusy(true)
    setError('')
    try {
      let result = await act(`stripe.${action}`, fields, setError)
      if (confirm && result?.status === 'reserved')
        result = await act('stripe.confirm', { payment: result.payment }, setError)
      if (result?.refresh) await act('open')
      if (result?.status === 'failed') toast('Payment declined. No payment was recorded.')
      if (result?.status === 'expired') toast('Your reservation expired. Review the design to try again.')
      return result
    } finally {
      active.current = false
      setBusy(false)
    }
  }
  return { submit, busy, error }
}

function Mode({ mode }) {
  return <span className="bp-mode"><FlaskConical size={14} />{modeName(mode)}</span>
}

function CheckoutTotal({ mode, cents }) {
  return (
    <div className="bp-total">
      <div className="between wrap">
        <Mode mode={mode} />
        <strong aria-live="polite">{money(cents)}</strong>
      </div>
      <small>{mode === 'stripe' ? 'Stripe test card ending in 4242. No real funds move.' :
        'Simulated locally, without Stripe. No card or real money involved.'}</small>
      {cents > 0 && <label className="check">
        <input type="checkbox" name="decline" /> Test a declined payment instead
      </label>}
    </div>
  )
}

function ErrorText({ error }) {
  return error ? <p className="bp-error" role="alert">{error}</p> : null
}

export function FlashCheckout({ post }) {
  const { s, go } = useApp()
  const { submit, busy, error } = usePayment()
  const [full, setFull] = useState(false)
  const priceCents = toCents(post.price)
  const amountCents = full ? priceCents : toCents(post.deposit)
  const mode = amountCents ? s.stripe.mode : 'simulation'
  const existing = s.stripe.payments.find((p) => p.post === post.id && pending(p))
  if (existing) return <PaymentDetails payment={existing} />
  async function checkout(e) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const result = await submit('pay', {
      mode, post: post.id, priceCents, amountCents, purpose: full ? 'flashPurchase' : 'flashDeposit',
      placement: data.get('placement'), description: data.get('description'),
      scenario: data.has('decline') ? 'decline' : 'success',
    }, e.nativeEvent.submitter?.name !== 'hold')
    if (result?.status === 'paid') go(`project/${result.project}`)
  }
  return (
    <form className="stack bp-checkout" onSubmit={checkout}>
      <label>Placement<input name="placement" defaultValue={post.placement} maxLength={120} required /></label>
      <label>Message to the artist
        <textarea name="description" maxLength={2000} placeholder="Sizing, availability or questions" rows={3} />
      </label>
      <div className="between"><span>Design price</span><strong>{money(priceCents)}</strong></div>
      {post.deposit < post.price && <div className="bp-choices">
        <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Deposit</button>
        <button type="button" aria-pressed={full} onClick={() => setFull(true)}>Pay in full</button>
      </div>}
      <div className="between muted"><span>Remaining after checkout</span><span>{money(priceCents - amountCents)}</span></div>
      <CheckoutTotal mode={mode} cents={amountCents} />
      <ErrorText error={error} />
      <button className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : !amountCents ? 'Confirm claim' : full ? `Pay ${money(amountCents)} & claim` :
          `Pay ${money(amountCents)} test deposit & claim`}
      </button>
      {amountCents > 0 && <button name="hold" className="btn ghost" disabled={busy}>Reserve for 15 minutes</button>}
      <small>Unpaid reservations expire automatically. A paid claim stays with you unless the artist returns it to inventory.</small>
    </form>
  )
}

export function ProjectCheckout({ project, purpose, offer, onDone }) {
  const { s } = useApp()
  const { submit, busy, error } = usePayment()
  const [value, setValue] = useState('')
  const [hours, setHours] = useState('2')
  const account = s.finance.projects.find((p) => p.project === project.id)
  const minutes = offer?.minutes ?? Math.round(Number(hours) * 60)
  const rate = account.rateCents
  const amountCents = purpose === 'deposit' ? Math.min(account.balanceCents, account.depositDueCents)
    : purpose === 'final' ? account.balanceCents
    : purpose === 'hours' ? offer ? offer.amountCents ?? toCents(offer.amount)
      : Number.isSafeInteger(minutes) && minutes >= 15 && minutes <= 6000 ? prorate(rate, minutes, 60) : 0
    : amount(value)
  const over = purpose === 'hours' && amountCents > account.bankCapacityCents
  const maximum = purpose === 'tip' ? 1000000 : account.balanceCents - 1
  const invalid = value && (!amountCents || amountCents > maximum)
  const mode = s.stripe.mode
  async function checkout(e) {
    e.preventDefault()
    if (invalid || over || !amountCents) return
    const result = await submit('pay', {
      mode, project: project.id, purpose, amountCents, version: project.ledger.length,
      ...(purpose === 'hours' ? { minutes, offer: offer?.id } : {}),
      scenario: new FormData(e.currentTarget).has('decline') ? 'decline' : 'success',
    })
    if (result) onDone?.()
  }
  return (
    <form className="stack bp-checkout" onSubmit={checkout}>
      <div className="between wrap"><strong>{project.title}</strong><small>{purposes[purpose]}</small></div>
      {purpose !== 'tip' && <div className="between"><span>Project balance</span><strong>{money(account.balanceCents)}</strong></div>}
      {purpose === 'hours' && <>
        {offer ? <p>{minutes} minutes · {offer.note || 'Artist offer'}</p> : <label>Block size (hours)
          <input type="number" name="hours" inputMode="decimal" value={hours} min=".25" max="100" step=".25"
            onChange={(e) => setHours(e.target.value)} required />
          <small>{money(rate)} per hour · Applies to this project only.</small>
        </label>}
        <small>Available for future work: {money(account.bankCapacityCents)}</small>
        {over && <ErrorText error="This block exceeds the remaining value of future work." />}
      </>}
      {['partial','tip'].includes(purpose) && <label>{purpose === 'tip' ? 'Tip' : 'Payment'} amount ($)
        <input type="number" inputMode="decimal" min=".01" step=".01" required value={value}
          max={maximum / 100} aria-invalid={!!invalid}
          onChange={(e) => setValue(e.target.value)} placeholder="0.00" />
        {purpose === 'tip' ? <small>Tips are separate from your project balance.</small>
          : <small>For the full amount, choose Pay balance.</small>}
      </label>}
      {invalid && <ErrorText error={`Enter $0.01 to ${money(maximum)} with at most two decimal places.`} />}
      {purpose === 'partial' && !invalid && amountCents > 0 &&
        <div className="between" role="status">Remaining after checkout<strong>{money(account.balanceCents - amountCents)}</strong></div>}
      <CheckoutTotal mode={mode} cents={amountCents} />
      <ErrorText error={error} />
      <button className="btn primary" disabled={busy || !amountCents || over || !!invalid}>
        <CreditCard size={17} />{busy ? 'Saving…' : purpose === 'hours' ? 'Buy hours' : `Pay ${money(amountCents)} · ${modeName(mode)}`}
      </button>
    </form>
  )
}

function PaymentDetails({ payment: p }) {
  const { me, s, go } = useApp()
  const { submit, busy, error } = usePayment()
  const [refund, setRefund] = useState(false)
  const artist = me.role === 'artist'
  const project = s.projects.find((item) => item.id === p.project)
  const lot = s.finance.lots.find((item) => item.id === p.entry)
  const remaining = lot?.remainingCents ?? (p.amountCents - p.refundedCents)
  const actionable = !p.needsReview && remaining > 0 && ['paid', 'partial_refund'].includes(p.status)
  const open = async (action, fields) => {
    const result = await submit(action, { payment: p.id, ...fields })
    if (result) setRefund(false)
    if (result?.project && p.post && ['confirm', 'retry'].includes(action)) go(`project/${result.project}`)
  }
  return (
    <div className="stack bp-detail">
      <div className="between wrap"><Mode mode={p.mode} /><strong>{status[p.status]} · {money(p.amountCents)}</strong></div>
      <small>{p.paidAt ? 'Receipt' : 'Checkout'} · {p.id}<br />{date(p.paidAt || p.created)}
        {p.minutes ? ` · ${p.minutes} minutes` : ''}</small>
      {p.refunds.map((r) => <div key={r.id} className="between wrap">
        <small>Refund {r.status} · {date(r.completed || r.created)}</small><strong>{money(r.amountCents)}</strong>
      </div>)}
      {p.refundedCents > 0 && <div className="between"><span>Net paid</span><strong>{money(p.amountCents - p.refundedCents)}</strong></div>}
      {p.status === 'reserved' && <p>Held until {date(p.expires)}. No payment yet.{p.decline && ' This test will be declined.'}</p>}
      {p.status === 'processing' && <p>Waiting for Stripe verification. Check the status before trying again.</p>}
      {p.needsReview && <p role="status">The Stripe refund differs from this receipt. Check status to reconcile it before issuing another refund.</p>}
      {p.connectMode && (
        <small>
          Connect prep ({p.connectMode}): display label <code>{p.displayLabel}</code> — illustration only, not a Connected Account.
          No destination charge executes; Finance commercial owns commission.
        </small>
      )}
      {p.post && p.paidAt && <small>{p.released ? 'Returned to inventory.' :
        'Flash stays claimed after cancellation or refund. The artist may relist a cancelled, unused project once fully refunded.'}</small>}
      <div className="row wrap">
        {p.status === 'reserved' && <>
          {!artist && <button className="btn primary" disabled={busy} onClick={() => open('confirm')}>Pay {money(p.amountCents)} & claim</button>}
          <button className="btn ghost" disabled={busy} onClick={() => open('cancel')}>Cancel reservation</button>
        </>}
        {!artist && p.status === 'failed' && <button className="btn" disabled={busy} onClick={() => open('retry')}>
          {p.post ? 'Reserve again' : `Retry ${money(p.amountCents)}`}
        </button>}
        {p.mode === 'stripe' && ['processing','paid','refunding','partial_refund'].includes(p.status) &&
          <button className="btn ghost small" disabled={busy} onClick={() => open('reconcile')}><RefreshCw size={14} />Check status</button>}
        {artist && actionable && <button className="btn ghost small" disabled={busy} onClick={() => setRefund(!refund)}>
          {refund ? 'Cancel refund' : 'Issue refund'}
        </button>}
        {artist && p.post && !p.released && project?.status === 'cancelled' && !project.sessions.length &&
          !project.paid && !project.balance && (p.status === 'refunded' || !p.amountCents) &&
          <button className="btn ghost small" disabled={busy} onClick={() => open('release')}>Return to inventory</button>}
        {project && <button className="btn small" onClick={() => go(`project/${project.id}`)}>Project<ArrowUpRight size={14} /></button>}
      </div>
      {artist && refund && actionable && <form className="stack" onSubmit={(e) => {
        e.preventDefault()
        open('refund', { amountCents: amount(new FormData(e.currentTarget).get('refund')), refundedCents: p.refundedCents })
      }}>
        <label>Refund amount ($)
          <input type="number" inputMode="decimal" name="refund" min=".01" max={remaining / 100} step=".01" required
            readOnly={!!lot} defaultValue={(remaining / 100).toFixed(2)} />
          {lot && <small>Only the remaining unused block can be refunded.</small>}
        </label>
        <button className="btn primary" disabled={busy}>Confirm {modeName(p.mode)} refund</button>
      </form>}
      <ErrorText error={error} />
    </div>
  )
}

function History({ payments, compact = false }) {
  return <div className="bp-history">
    {payments.map((p) => <details key={p.id} open={pending(p) || undefined}>
      <summary>
        <ReceiptText size={18} />
        <span><strong>{compact ? purposes[p.purpose] : p.title}</strong>
          <small>{compact ? date(p.created) : purposes[p.purpose]} · {modeName(p.mode)}</small>
        </span>
        <span><strong>{money(p.amountCents)}</strong><small className={`bp-state-${p.status}`}>{status[p.status]}</small></span>
        <ChevronDown size={16} />
      </summary>
      <PaymentDetails payment={p} />
    </details>)}
  </div>
}

export function ProjectPayments({ project }) {
  const { s, me } = useApp()
  const [choice, choose] = useState(null)
  const payments = s.stripe.payments.filter((p) => p.project === project.id)
  const balance = s.finance.projects.find((p) => p.project === project.id)?.balanceCents || 0
  const canPay = me.role === 'collector' && !payments.some(pending)
  const active = ['active', 'completed'].includes(project.status)
  const options = []
  if (canPay && project.status === 'accepted') options.push(['deposit','Pay deposit'])
  if (canPay && active) {
    if (balance > 0) options.push(['final','Pay balance'])
    if (balance > 1) options.push(['partial','Partial payment'])
    if (balance > 0 && project.status === 'active') {
      if (project.rate) options.push(['hours','Add hours'])
      for (const offer of project.offers.filter((item) => item.status === 'open'))
        options.push(['hours', `Buy ${offer.minutes} min · ${money(offer.amountCents ?? toCents(offer.amount))}`, offer])
    }
    options.push(['tip','Add tip'])
  }
  if (!options.length && !payments.length) return null
  return <section className="panel stack bp-payments">
    <div className="between wrap"><h3>Payments</h3><Mode mode={s.stripe.mode} /></div>
    {!!options.length && <div className="row wrap">
      {options.map(([purpose, label, offer]) => <button key={offer?.id || purpose} className="btn small"
        onClick={() => choose({ purpose, offer })}>{label}</button>)}
    </div>}
    <History payments={payments} compact />
    {choice && <Modal title={purposes[choice.purpose]} onClose={() => choose(null)}>
      <ProjectCheckout project={project} {...choice} onDone={() => choose(null)} />
    </Modal>}
  </section>
}

export default function Payments() {
  const { s, me, go } = useApp()
  const { payments, mode } = s.stripe
  return <div className="stack bp-payments bp-page">
    <header className="between wrap"><h1>Payments</h1><Mode mode={mode} /></header>
    <p className="muted">{mode === 'stripe' ? 'Stripe test payments use a test card only. No real funds move.' :
      'Stripe test checkout is not configured. These payments are simulated without a card or real money.'}</p>
    <p className="muted bp-payment-class">
      Payments here are for in-person tattoo services (deposits, sessions, shop fees) — not digital goods, subscriptions, or App Store In-App Purchase. Live card billing is disabled in this beta.
    </p>
    <div className="panel stack">
      <div className="between wrap">
        <h2>Activity & receipts</h2>
        <button className="btn small ghost" onClick={() => go('projects')}>Projects<ArrowUpRight size={14} /></button>
      </div>
      {payments.length ? <History payments={payments} /> : <p className="muted">No checkouts yet. Payments from your projects and flash claims will appear here.</p>}
    </div>
    {me.role === 'artist' && <section className="panel stack">
      <div className="between wrap"><h3>Stripe Connect</h3><span className="eyebrow">{s.stripe.connect?.prep ? 'Prep on' : 'Prep off'}</span></div>
      <p className="muted">{s.stripe.connect?.summary}</p>
      <small>
        Flag: {s.stripe.connect?.flag}. Display labels (bp-slot-…) are not Connected Accounts. Transfers, destination charges, onboarding, and application fees stay inactive.
      </small>
    </section>}
  </div>
}
