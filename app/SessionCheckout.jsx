'use client'

import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { formatCents, previewSession, projectFinance, prorate, toCents } from '../lib/finance.mjs'
import { useApp } from './ui'

const dollars = (cents) => (cents / 100).toFixed(2)
const cents = (value) => (value ? toCents(value) : 0)
const time = (minutes) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`

function Amount({ label, value, onChange, max, placeholder, required = false }) {
  return (
    <label>
      {label} ($)
      <input
        type="number"
        inputMode="decimal"
        step="0.01"
        min={required ? '0.01' : '0'}
        required={required}
        max={max == null ? 1000000 : dollars(max)}
        value={value}
        placeholder={placeholder || '0.00'}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

// This is an estimate only. Saving replays the calculation on the locked project.
export function PaymentMethod() {
  return (
    <label>
      Payment method
      <select name="method" required defaultValue="">
        <option value="" disabled>
          Choose how you were paid
        </option>
        <option value="cash">Cash</option>
        <option value="card">Card terminal</option>
        <option value="transfer">Bank transfer</option>
        <option value="other">Other</option>
      </select>
    </label>
  )
}

function Commission({ project, estimate }) {
  const { s } = useApp()
  const agreement = s.commercial.agreements.findLast((a) => a.artist === project.artist && !a.end)
  if (!agreement?.basisPoints || (project.studio && project.studio !== agreement.studio)) return null
  const base =
    estimate.chargeCents +
    (agreement.tips ? estimate.tipCents : 0) -
    (agreement.deposits ? 0 : estimate.depositAppliedCents) -
    (agreement.prepaid ? 0 : estimate.bankCents)
  const previous = s.commercial.shares
    .filter((x) => x.project === project.id && x.agreement === agreement.id)
    .reduce((sum, x) => sum + (x.baseCents || 0), 0)
  const split = (amount) => Math.sign(amount) * prorate(Math.abs(amount), agreement.basisPoints, 10000)
  return (
    <div className="between">
      <span>
        Studio · {agreement.basisPoints / 100}%{!agreement.tips && ' excl. tip'}
      </span>
      <b>{formatCents(split(previous + base) - split(previous))}</b>
    </div>
  )
}

export default function SessionCheckout({ project, item, type }) {
  const session = type === 'session'
  const depositOnly = project.status === 'accepted'
  const [next, setNext] = useState(type === 'complete' ? 'finish' : 'later')
  const finish = next === 'finish'
  const [minutes, setMinutes] = useState(item?.minutes || 120)
  const [draw, setDraw] = useState(null)
  const [charge, setCharge] = useState('')
  const [deposit, setDeposit] = useState('')
  const [payment, setPayment] = useState('')
  const [tip, setTip] = useState('')
  const totals = projectFinance(project)
  const cap = Math.max(0, Math.min(Number(minutes), project.balance))
  const used = draw ?? cap
  const fields = {
    minutes: Number(minutes),
    used: Number(used),
    finish,
  }
  let estimate, error
  const due = depositOnly ? totals.depositDueCents : totals.balanceCents
  try {
    fields.paymentCents = cents(payment)
    fields.tipCents = cents(tip)
    if (session) {
      if (!finish && charge) fields.chargeCents = cents(charge)
      if (!finish && deposit) fields.depositAppliedCents = cents(deposit)
      estimate = previewSession(project, fields)
      if (finish && project.balance > Number(used))
        throw Error('Use or resolve the remaining prepaid time before closing.')
    } else {
      if (fields.paymentCents > due) throw Error('Payment exceeds the amount due.')
      estimate = {
        chargeCents: due,
        bankCents: 0,
        depositAppliedCents: 0,
        paymentCents: fields.paymentCents,
        tipCents: fields.tipCents,
        dueCents: due - fields.paymentCents,
      }
    }
  } catch (e) {
    error = e.message
  }
  const fullPayment = estimate && Math.min(due, estimate.dueCents + estimate.paymentCents)
  const collect = type === 'collect'
  return (
    <>
      {item && (
        <span className="row muted">
          <CalendarDays size={16} />
          {new Date(item.start).toLocaleString('en-US', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })}
        </span>
      )}
      <input type="hidden" name="ledgerSize" value={project.ledger.length} />
      {session && (
        <>
          <label>
            After this sitting
            <select value={next} onChange={(e) => setNext(e.target.value)}>
              <option value="later">Keep project open</option>
              <option value="book">Book next session</option>
              <option value="finish">Finish project today</option>
            </select>
          </label>
          {finish && <input type="hidden" name="finish" value="yes" />}
          <div className="pj-pair">
            <label>
              Actual duration (minutes)
              <input
                type="number"
                min="1"
                max="720"
                inputMode="numeric"
                value={minutes}
                name="minutes"
                required
                onChange={(e) => {
                  setMinutes(e.target.value)
                  setDraw(null)
                }}
              />
            </label>
            <label>
              Deduct (minutes)
              <input
                type="number"
                inputMode="numeric"
                name="used"
                value={used}
                readOnly={!project.balance}
                min="0"
                max={cap}
                onChange={(e) => setDraw(e.target.value)}
                required
              />
            </label>
          </div>
          <small>
            Hour Bank · {time(project.balance)} available → {time(Math.max(0, project.balance - used))} left
          </small>
          {next === 'book' && (
            <>
              <label>
                Next sitting · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                <input type="datetime-local" name="nextStart" required />
              </label>
              <label>
                Next duration (minutes)
                <input type="number" name="nextMinutes" inputMode="numeric" min="15" max="720" defaultValue={120} required />
              </label>
            </>
          )}
        </>
      )}
      {session && !finish && (
        <>
          <div className="pj-pair">
            <Amount
              label="Session price"
              value={charge}
              onChange={setCharge}
              placeholder={estimate ? dollars(estimate.chargeCents) : 'Auto'}
            />
            <Amount
              label="Apply deposit"
              value={deposit}
              onChange={setDeposit}
              max={totals.depositCents}
              placeholder={estimate ? dollars(estimate.depositAppliedCents) : 'Auto'}
            />
          </div>
          <small>Leave blank for automatic amounts. Deposit held: {formatCents(totals.depositCents)}.</small>
        </>
      )}
      <div className={depositOnly || !due ? 'stack' : 'pj-pair'}>
        {due > 0 && <Amount
          label={depositOnly ? 'Deposit received' : 'Payment received'}
          value={payment}
          onChange={setPayment}
          max={due}
          required={collect && !fields.tipCents}
        />}
        {!depositOnly && <Amount label="Tip received" value={tip} onChange={setTip} required={collect && !due} />}
      </div>
      {!error && fullPayment > estimate.paymentCents && (
        <button
          type="button"
          className="btn ghost"
          onClick={() => setPayment(dollars(fullPayment))}
        >
          Apply full payment · {formatCents(fullPayment)}
        </button>
      )}
      {(fields.paymentCents > 0 || fields.tipCents > 0) && <PaymentMethod />}
      <div className="pj-checkout" aria-live="polite">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          <>
            <div className="between">
              <b>{session ? 'Session price' : depositOnly ? 'Deposit due' : 'Project balance'}</b>
              <b>{formatCents(estimate.chargeCents)}</b>
            </div>
            {session && (
              <>
                <div className="between">
                  <span>Prepaid time applied</span>
                  <span>−{formatCents(estimate.bankCents)}</span>
                </div>
                <div className="between">
                  <span>Deposit applied</span>
                  <span>−{formatCents(estimate.depositAppliedCents)}</span>
                </div>
                {estimate.priorDueCents > 0 && (
                  <div className="between">
                    <span>Previous balance due</span>
                    <b>{formatCents(estimate.priorDueCents)}</b>
                  </div>
                )}
                {estimate.paymentAppliedCents > 0 && (
                  <div className="between">
                    <span>Prior payment applied</span>
                    <span>−{formatCents(estimate.paymentAppliedCents)}</span>
                  </div>
                )}
              </>
            )}
            <div className="between">
              <span>Payment now</span>
              <span>−{formatCents(estimate.paymentCents)}</span>
            </div>
            <div className="between pj-line">
              <b>{session ? 'Session balance' : 'Still due'}</b>
              <b>{formatCents(estimate.dueCents)}</b>
            </div>
            {session && (
              <div className="between">
                <span>Project balance</span>
                <b>{formatCents(due - estimate.paymentCents)}</b>
              </div>
            )}
            {estimate.tipCents > 0 && <>
              <div className="between">
                <span>Tip · separate from service</span>
                <span>{formatCents(estimate.tipCents)}</span>
              </div>
              <div className="between">
                <b>Total received now</b>
                <b>{formatCents(estimate.paymentCents + estimate.tipCents)}</b>
              </div>
            </>}
            {session && <Commission project={project} estimate={estimate} />}
          </>
        )}
        <small>Records a payment only. No card is charged.</small>
      </div>
      {totals.cashCents + fields.paymentCents + fields.tipCents > 0 && (
        <label className="pj-check">
          <input type="checkbox" name="receipt" /> Save receipt for both of you
        </label>
      )}
      {Object.entries(fields)
        .filter(([key, value]) => key.endsWith('Cents') && value !== undefined)
        .map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
    </>
  )
}
