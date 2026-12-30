'use client'
import { useState } from 'react'
import { CirclePlus, LockKeyhole, Paperclip, Repeat2, Tags } from 'lucide-react'
import { Modal, Upload, useApp, BpImg } from '../../ui'
import { today } from '../../../lib/finance/expenses.mjs'
import { formatCents as money } from '../../../lib/finance/money.mjs'
import { commercialReport } from '../../../lib/finance/studio.mjs'
import { Amount, cents, Description, Save, useAction } from './controls'
import { day } from './pdf.mjs'

function Add({ category, project, close, saved }) {
  const { s, me } = useApp()
  const [receipt, setReceipt] = useState('')
  const [uploading, setUploading] = useState(false)
  const state = useAction()
  function submit(event) {
    event.preventDefault()
    if (uploading) return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    state.submit('expense', () => ({
      vendor: data.vendor, category: data.category, amountCents: cents(data.amount), date: data.date,
      cadence: data.cadence, project: data.project, note: data.note, receipt,
    }), () => saved(data))
  }
  return <Modal title="New expense" onClose={close}>
    <form className="stack cm" onSubmit={submit}>
      <label>Vendor<input required name="vendor" autoCapitalize="words" maxLength={100} placeholder="Supplier or business" /></label>
      <div className="cm-pair cm-expense-date">
        <Amount label="Amount ($)" name="amount" min=".01" max="1000000" required />
        <label>Date (MT)<input name="date" type="date" min="2000-01-01" max={today()} defaultValue={today()} required /></label>
      </div>
      <label>Category
        <select name="category" defaultValue={category || ''} required>
          <option value="" disabled>Choose a category</option>
          {s.commercial.categories.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>Repeat
        <select name="cadence">
          <option value="once">One time</option><option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
        </select>
        <small>Repeats appear automatically on their due dates. Nothing is charged.</small>
      </label>
      {me.role === 'artist' && <label>Project
        <select name="project" defaultValue={project || ''}>
          <option value="">General overhead</option>
          {s.projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </label>}
      <label>Note<input name="note" maxLength={500} placeholder="Optional details" /></label>
      <Upload purpose="receipt" label="Attach receipt photo" value={receipt} onChange={setReceipt} onBusy={setUploading} />
      <small className="row"><LockKeyhole size={15} />Private to your account. Log only costs not already deducted.</small>
      <Save state={state} disabled={uploading}>{uploading ? 'Uploading receipt…' : 'Save expense'}</Save>
    </form>
  </Modal>
}

function ReceiptViewer({ src, alt, close }) {
  return <Modal title="Receipt" onClose={close}>
    <div className="cm stack">
      <BpImg className="cm-photo" src={src} alt={alt} />
      <button type="button" className="btn" onClick={close}>Back to expense details</button>
    </div>
  </Modal>
}

function Detail({ expense, close }) {
  const state = useAction()
  const { s } = useApp()
  const [viewing, setViewing] = useState(false)
  const project = s.projects.find(p => p.id === expense.project)
  const receiptAlt = `Private receipt from ${expense.vendor}`
  if (viewing && expense.receipt) {
    return <ReceiptViewer src={expense.receipt} alt={receiptAlt} close={() => setViewing(false)} />
  }
  return <Modal title="Expense details" onClose={close}>
    <div className="cm stack">
      <div className="between"><h3>{expense.vendor}</h3><strong>{money(expense.amountCents)}</strong></div>
      <p>{day(expense.created)} · {expense.category}{project && ` · ${project.title}`}</p>
      {expense.note && <p>{expense.note}</p>}
      {expense.receipt && <button type="button" className="cm-receipt" onClick={() => setViewing(true)}>
        <BpImg className="cm-photo" src={expense.receipt} alt={receiptAlt} />
      </button>}
      {expense.cadence !== 'once' && <p className="muted">
        {expense.ended ? `Ended ${expense.ended}` : `Repeats ${expense.cadence} until stopped.`}
      </p>}
      {expense.cadence !== 'once' && !expense.ended &&
        <button className="btn ghost" disabled={state.busy}
          onClick={() => state.submit('stop', { id: expense.series }, close)}>Stop future repeats</button>}
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </div>
  </Modal>
}

export function Expenses(props) {
  const { s } = useApp()
  const [dialog, setDialog] = useState(null)
  const [category, setCategory] = useState('')
  const state = useAction()
  const filters = props.filters || props
  const { expenses } = commercialReport(s.commercial, filters)
  const rows = expenses.filter(e => !category || e.category === category)
  const close = () => setDialog(null)
  return <section className="cm stack">
    <Description title="Expenses" actions={<div className="row wrap">
      <button className="btn ghost" onClick={() => { state.setError(''); setDialog('category') }}><Tags size={16} />Category</button>
      <button className="btn primary" onClick={() => setDialog('add')}><CirclePlus size={17} />Add expense</button>
    </div>}>Private purchases and recurring costs</Description>
    <div className="between wrap cm-box">
      <select className="cm-select" aria-label="Expense category" value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">All categories</option>
        {s.commercial.categories.map(name => <option key={name}>{name}</option>)}
      </select>
      <strong className="cm-figure">{money(rows.reduce((n, e) => n + e.amountCents, 0))}</strong>
    </div>
    {rows.length ? <div className="cm-list">{rows.map(e =>
      <button className="cm-line" key={e.id} onClick={() => setDialog(e)}>
        <span><strong>{e.vendor}</strong><small>{e.category} · {day(e.created)}</small></span>
        <span className="row">{e.receipt && <Paperclip aria-label="Receipt" size={14} />}
          {e.cadence !== 'once' && <Repeat2 aria-label={e.cadence} size={15} />}{money(e.amountCents)}</span>
      </button>)}</div> : <p className="cm-empty">No expenses in this selection.</p>}
    {dialog === 'add' && <Add category={category} project={filters.project} close={close} saved={data => {
      if (category && data.category !== category) setCategory(data.category)
      props.onSaved?.(data.date)
      close()
    }} />}
    {dialog === 'category' && <Modal title="New category" onClose={close}>
      <form className="cm stack" onSubmit={event => {
        event.preventDefault()
        const name = new FormData(event.currentTarget).get('name').trim()
        state.submit('category', { name }, () => { setCategory(name); close() })
      }}>
        <label>Category name<input name="name" maxLength={48} placeholder="e.g. Stencil supplies" required /></label>
        <Save state={state}>Add category</Save>
      </form>
    </Modal>}
    {dialog?.id && <Detail expense={dialog} close={close} />}
  </section>
}
