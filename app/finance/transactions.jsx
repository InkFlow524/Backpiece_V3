import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Plus, Search } from 'lucide-react'
import { Modal, useApp } from '../ui'
import { dateLabel, metricValue } from '../../lib/finance-reports.mjs'
import { toCents } from '../../lib/finance.mjs'

const types = {
  payment: 'Payment', deposit: 'Deposit', tip: 'Tip', purchase: 'Hour Bank purchase', adjustment: 'Time adjustment',
  session: 'Session', refund: 'Refund', completion: 'Completion', correction: 'Correction',
  expense: 'Expense', accrual: 'Studio accrual', settlement: 'Settlement',
}
const fields = {
  cashCents: 'Cash collected', earnedCents: 'Service earned', tipCents: 'Tips', refundCents: 'Refunded',
  feeCents: 'Processing fee', depositCents: 'Deposit change', depositAppliedCents: 'Deposit applied',
  bankCents: 'Hour Bank change', bankAppliedCents: 'Hour Bank applied', billableMinutes: 'Billable time',
  commissionCents: 'Commission', rentCents: 'Booth rent', settledCents: 'Settlement', expenseCents: 'Expense',
}

function Entry({ row, metric, manage }) {
  const { go, me, s } = useApp()
  const key = metric || (row.kind === 'settlement' ? 'settledCents' : row.kind === 'accrual' ? 'studioCents'
    : row.kind === 'expense' ? 'expenseCents' : row.cashCents ? 'cashCents' : row.earnedCents ? 'earnedCents' : 'bankMinutes')
  const value = key === 'bankMinutes' ? row.minutes : row[key]
  const reversible = manage && me.role === 'artist' && row.cashCents != null && !row.managed &&
    !['correction', 'completion', 'refund'].includes(row.kind) && !s.finance.transactions.some((t) => t.reverses === row.id)
  const refunded = reversible && s.finance.transactions.some((t) => t.refundOf === row.id)
  return <details className="fin-source">
    <summary>
      <span><strong>{row.detail}</strong>
        <small>{dateLabel(row.created, { month: 'short', day: 'numeric' })} · {types[row.kind] || row.kind}
          {row.clientName && ` · ${row.clientName}`}</small>
      </span>
      <span className="fin-entry-value"><b>{metricValue(key, value)}</b>
        {!metric && <small>{fields[key] || (key === 'studioCents' ? 'Accrued' : 'Time')}</small>}
      </span>
      <ChevronDown size={16}/>
    </summary>
    <div className="fin-entry-body stack">
      <small>{dateLabel(row.created, { dateStyle: 'medium', timeStyle: 'short' })} MT{row.method && ` · ${row.method}`}</small>
      {Object.entries(fields).map(([field, label]) => row[field] ? <div className="between" key={field}>
        {label}<b>{metricValue(field, row[field])}</b>
      </div> : null)}
      {!!row.minutes && <div className="between">Hour Bank time<b>{metricValue('bankMinutes', row.minutes)}</b></div>}
      {row.category && <span>{row.category}</span>}
      {row.note && <p>{row.note}</p>}
      <small>Record · {row.id}</small>
      {row.reverses && <small>Corrects · {row.reverses}</small>}
      {row.refundOf && <small>Refunds · {row.refundOf}</small>}
      {row.session && <small>Session · {row.session}</small>}
      {row.project && <button className="text-link" onClick={() => go(`project/${row.project}`)}>View project <ArrowUpRight size={15}/></button>}
      {reversible && <div className="row wrap">
        {row.cashCents > 0 && <button className="btn ghost small" onClick={() => manage({ kind: 'refund', row })}>Record refund</button>}
        {!refunded && <button className="btn ghost small" onClick={() => manage({ kind: 'correction', row })}>Reverse entry</button>}
      </div>}
    </div>
  </details>
}

export function Transactions({ rows, metric, compact }) {
  const { me, s } = useApp()
  const [query, search] = useState('')
  const [type, setType] = useState('')
  const [form, manage] = useState(null)
  const [count, setCount] = useState(30)
  const shown = rows.filter((row) => (!type || type === row.kind) &&
    [row.id, row.detail, row.clientName, row.category, row.partyName, row.method, types[row.kind]]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const projects = me.role === 'artist' ? s.finance?.projects.filter((p) => ['active', 'accepted', 'completed'].includes(p.status)) : []
  return <div className="fin-transactions">
    {!compact && <div className="fin-tools">
      <label className="searchbox"><Search size={16}/>
        <input type="search" aria-label="Search transactions" placeholder="Search transactions" value={query} onChange={(e) => search(e.target.value)}/>
      </label>
      <select aria-label="Transaction type" value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">All types</option>
        {[...new Set(rows.map((row) => row.kind))].map((kind) => <option key={kind} value={kind}>{types[kind] || kind}</option>)}
      </select>
      {!!projects?.length && <button className="btn primary" onClick={() => manage({})}><Plus size={17}/> Add entry</button>}
    </div>}
    {shown.slice(0, count).map((row) => <Entry key={row.id} row={row} metric={metric} manage={!compact && manage}/>)}
    {count < shown.length && <button className="btn ghost" onClick={() => setCount(count + 30)}>Show more</button>}
    {!shown.length && <p className="muted">{query || type ? 'No matches. Try another search or type.' : 'No matching entries for this period.'}</p>}
    {form && <RecordEntry {...form} projects={projects} close={() => manage(null)}/>}
  </div>
}

function RecordEntry({ row, projects, kind: action, close }) {
  const { act } = useApp()
  const [id, choose] = useState(row?.project || projects[0].project)
  const [type, setType] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const status = projects.find((p) => p.project === id)?.status
  const allowed = status === 'accepted' ? ['deposit'] : status === 'completed' ? ['payment', 'tip']
    : ['payment', 'tip', 'deposit', 'purchase', 'adjustment']
  const kind = action || (allowed.includes(type) ? type : allowed[0])
  const correction = kind === 'correction'
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { amount, fee, minutes, method, note } = Object.fromEntries(new FormData(event.currentTarget))
      const result = await act(correction ? 'finance.correct' : 'finance.record', {
        id, kind, note, method, entry: row?.id, amountCents: toCents(amount || '0'),
        feeCents: toCents(fee || '0'), minutes: Number(minutes || 0),
      }, setError)
      if (result) close()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return <Modal title={correction ? 'Reverse entry' : row ? 'Record refund' : 'Add ledger entry'} onClose={close}>
    <form className="stack" onSubmit={submit}>
      <p className="muted">{correction ? 'Adds an opposite entry and keeps the original.' : 'Record an offline transaction as of today.'} No money moves.</p>
      {row ? <strong>{row.projectName} · {types[row.kind]} · {metricValue('cashCents', row.cashCents)}</strong> : <>
        <label>Project<select value={id} onChange={(e) => choose(e.target.value)}>
          {projects.map((p) => <option key={p.project} value={p.project}>{p.title}</option>)}
        </select></label>
        <label>Entry type<select value={kind} onChange={(e) => setType(e.target.value)}>
          {allowed.map((key) => <option key={key} value={key}>{types[key]}</option>)}
        </select></label>
      </>}
      {!correction && kind !== 'adjustment' && <label>Amount (USD)<input name="amount" type="number" inputMode="decimal" min=".01" step=".01" required/></label>}
      {['purchase', 'adjustment'].includes(kind) && <label>Hour Bank minutes<input name="minutes" type="number" min={kind === 'purchase' ? 1 : -6000} max={6000} required/></label>}
      {!row && kind !== 'adjustment' && <div className="pair">
        <label>Method<select name="method">{['cash', 'card', 'transfer', 'other'].map((m) => <option key={m}>{m}</option>)}</select></label>
        <label>Fee (USD)<input name="fee" type="number" inputMode="decimal" min="0" step=".01" placeholder="0.00"/></label>
      </div>}
      <label>{row ? 'Reason' : 'Note'}<textarea required name="note" maxLength={500}/></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button disabled={busy} className="btn primary">{busy ? 'Saving…' : correction ? 'Confirm reversal' : 'Save entry'}</button>
    </form>
  </Modal>
}
