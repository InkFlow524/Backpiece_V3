'use client'

import { useMemo, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Download, FileText, Table2 } from 'lucide-react'
import { Modal, useApp } from './ui'
import { exportFile, previewPDF } from './platform.mjs'
import PDFPreview from './finance/PDFPreview'
import { Documents, Expenses, Studio } from './finance/commercial'
import { Overview } from './finance/metrics'
import { Transactions } from './finance/transactions'
import {
  buildReports, dateInput, journal, moveRange, rangeLabel, reportCSV, reportPDF, reportRange, snapshot,
} from '../lib/finance-reports.mjs'
import './finance.css'

const periods = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year', custom: 'Custom' }
const lastDay = (range) => dateInput(Date.parse(range.to) - 1)

function PeriodPicker({ range, onChange }) {
  const [custom, edit] = useState(false)
  const [error, setError] = useState('')
  function apply(fn) {
    try {
      onChange(fn())
      edit(false)
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }
  function choose(period) {
    setError('')
    if (period === 'custom') edit(true)
    else apply(() => reportRange(period))
  }
  const current = range.period !== 'custom' && reportRange(range.period).from === range.from
  return <>
    <div className="fin-range">
      <div className="fin-periods" role="group" aria-label="Reporting period">
        {Object.entries(periods).map(([key, title]) =>
          <button key={key} onClick={() => choose(key)} aria-pressed={range.period === key}>{title}</button>)}
      </div>
      <div className="fin-dates">
        <button className="icon-btn" aria-label="Previous period" onClick={() => apply(() => moveRange(range, -1))}><ChevronLeft size={18}/></button>
        <button className="row" onClick={() => choose('custom')}><CalendarDays size={15}/> {rangeLabel(range)}</button>
        <button className="icon-btn" aria-label="Next period" onClick={() => apply(() => moveRange(range, 1))}><ChevronRight size={18}/></button>
      </div>
    </div>
    {!current && range.period !== 'custom' && <button className="text-link fin-reset" onClick={() => choose(range.period)}>Back to this {range.period}</button>}
    {!custom && error && <p role="alert" className="error">{error}</p>}
    {custom && <Modal title="Custom range" onClose={() => { edit(false); setError('') }}>
      <form className="stack fin-custom" onSubmit={(event) => {
        event.preventDefault()
        const { start, end } = Object.fromEntries(new FormData(event.currentTarget))
        apply(() => reportRange('custom', start, end))
      }}>
        <label>From<input type="date" name="start" defaultValue={dateInput(range.from)} required/></label>
        <label>Through<input type="date" name="end" defaultValue={lastDay(range)} required/></label>
        <small>Includes both days in Mountain Time. Compares with the same number of preceding days.</small>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="btn primary">Apply dates</button>
      </form>
    </Modal>}
  </>
}

function Reports({ range, reserve, close, initialReport }) {
  const { s, me } = useApp()
  const [selected, select] = useState(initialReport)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [preview, setPreview] = useState(null)
  const reports = useMemo(() => buildReports(s, me, range, reserve), [s, me, range, reserve])
  const report = reports.find((r) => r.id === selected)
  async function download(type) {
    if (busy) return
    setBusy(type)
    setStatus('')
    try {
      const pdf = type !== 'csv'
      const data = pdf ? await reportPDF(report) : reportCSV(report)
      const name = `backpiece-${report.id}-${dateInput(range.from)}-${lastDay(range)}.${pdf ? 'pdf' : 'csv'}`
      const file = new File([data], name, { type: pdf ? 'application/pdf' : 'text/csv;charset=utf-8' })
      if (type === 'preview') {
        await previewPDF(file, setPreview)
        return
      }
      await exportFile(file)
      setStatus(`Prepared ${report.title} · ${type.toUpperCase()}`)
    } catch (error) {
      if (error.name !== 'AbortError') setStatus('Could not prepare this file. Try a smaller date range or another format.')
    } finally {
      setBusy('')
    }
  }
  return <Modal title="Download reports" onClose={close}>
    <div className="stack fin-reports">
      <p className="muted">{rangeLabel(range)} · MT · USD</p>
      <label>Report<select disabled={!!busy} value={selected} onChange={(event) => { select(event.target.value); setStatus('') }}>
        {reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
      </select></label>
      <p>{report.note}</p>
      <small>{report.rows.length ? `${report.rows.length} rows` : 'No matching entries'}{report.summary && ` · ${report.summary}`}</small>
      <div className="pair">{['csv', 'pdf'].map((type) =>
        <button disabled={!!busy} className={`btn ${type === 'pdf' ? 'primary' : 'ghost'}`} key={type} onClick={() => download(type)}>
          {type === 'pdf' ? <FileText size={17}/> : <Table2 size={17}/>}
          {busy === type ? 'Preparing…' : type.toUpperCase()}
        </button>)}</div>
      <button className="btn ghost" disabled={!!busy} onClick={() => download('preview')}>
        {busy === 'preview' ? 'Preparing…' : 'Preview PDF'}
      </button>
      {preview && <PDFPreview file={preview} close={() => setPreview(null)} />}
      <small>PDFs include the CSV as an attachment. Keep downloaded financial records private.</small>
      {status && <p role="status">{status}</p>}
    </div>
  </Modal>
}

function Workspace() {
  const { s, me, id } = useApp()
  const tabs = { overview: 'Overview', transactions: 'Transactions', expenses: 'Expenses',
    ...(me.role === 'artist' && { invoices: 'Invoices' }), studio: 'Studio' }
  const [tab, setTab] = useState(Object.hasOwn(tabs, id) ? id : 'overview')
  const [range, setRange] = useState(() => reportRange('month'))
  const [reserve, setReserve] = useState(null)
  const [reports, showReports] = useState(id === 'reports' ? 'profit-loss' : '')
  const [expenseDate, setExpenseDate] = useState('')
  const filters = useMemo(() => ({ from: range.from, to: range.to }), [range])
  const data = useMemo(() => snapshot(s, me, filters), [s, me, filters])
  const previous = useMemo(() => snapshot(s, me, range.previous).totals, [s, me, range])
  const rows = useMemo(() => journal(s, me, data), [s, me, data])
  return <div className="fin-workspace">
    <header className="between wrap">
      <h1>Finance</h1>
      <div className="row wrap fin-exports">
        <button className="btn ghost" onClick={() => showReports('accountant')}><Table2 size={17}/> Accountant export</button>
        <button className="btn primary" onClick={() => showReports('profit-loss')}><Download size={17}/> Reports</button>
      </div>
    </header>
    <nav className="tabs" aria-label="Finance">
      {Object.entries(tabs).map(([key, label]) => <button key={key} aria-pressed={tab === key}
        onClick={(e) => { setTab(key); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }}>{label}</button>)}
    </nav>
    <PeriodPicker range={range} onChange={next => { setExpenseDate(''); setRange(next) }}/>
    {tab === 'overview' && <Overview {...{ data, previous, range, rows, reserve, setReserve }}/>}
    {tab === 'transactions' && <Transactions rows={rows}/>}
    {tab === 'expenses' && <>
      {expenseDate && (expenseDate < dateInput(range.from) || expenseDate > lastDay(range)) &&
        <div className="between wrap" role="status">
          <span>Saved outside this period.</span>
          <button className="btn ghost" onClick={() => setRange(reportRange('custom', expenseDate, expenseDate))}>View {expenseDate}</button>
        </div>}
      <Expenses filters={filters} onSaved={setExpenseDate}/>
    </>}
    {tab === 'invoices' && <Documents filters={filters}/>}
    {tab === 'studio' && <Studio filters={filters}/>}
    <small className="fin-foot">USD · Mountain Time{me.role === 'studio' && ' · Only shared studio totals and your own expenses'}</small>
    {reports && <Reports range={range} reserve={reserve} initialReport={reports} close={() => showReports('')}/>}
  </div>
}

export default function Finance() {
  const { me } = useApp()
  return ['artist', 'studio'].includes(me.role) ? <Workspace key={me.id}/> :
    <p className="muted">Finance is available to artists and studio owners.</p>
}
