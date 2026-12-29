'use client'
import { useRef, useState } from 'react'
import { Download, FileText, Plus, ReceiptText, X } from 'lucide-react'
import { Modal, useApp } from '../../ui'
import { exportFile, previewPDF } from '../../platform.mjs'
import PDFPreview from '../PDFPreview'
import { formatCents as money } from '../../../lib/finance/money.mjs'
import { billable, documentDraft, documentSnapshot } from '../../../lib/finance/invoices.mjs'
import { commercialReport } from '../../../lib/finance/studio.mjs'
import { Amount, cents, Description, dollars, Save, useAction } from './controls'
import { day, documentPDF, sections } from './pdf.mjs'

function DownloadPDF({ doc }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  async function download(show) {
    setBusy(true)
    setError('')
    try {
      const bytes = await documentPDF(documentSnapshot(doc))
      const file = new File([bytes], `Backpiece-${doc.kind}-${doc.number || 'draft'}.pdf`, { type: 'application/pdf' })
      if (show) await previewPDF(file, setPreview)
      else await exportFile(file)
    } catch (error) {
      if (error.name !== 'AbortError') setError('PDF could not be prepared. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return <>
    <button type="button" className="btn ghost" onClick={() => download(false)} disabled={busy}>
      <Download size={16} />{busy ? 'Preparing…' : 'Download PDF'}
    </button>
    <button type="button" className="btn ghost" onClick={() => download(true)} disabled={busy}>Preview PDF</button>
    {preview && <PDFPreview file={preview} close={() => setPreview(null)} />}
    {error && <p className="error" role="alert">{error}</p>}
  </>
}

function Status({ doc }) {
  const live = doc.current
  if (!live) return null
  const label = { unpaid: 'Unpaid', partial: 'Partially paid', paid: 'Paid in full', credit: 'Credit balance' }[live.paymentStatus] || live.paymentStatus
  return <p className="cm-box muted">
    <strong>Now:</strong> {label} · {money(live.dueCents)} project balance · {money(live.outstandingCents)} work outstanding
    {live.stale && ' · Payments changed since this PDF was issued'}
  </p>
}

function Paper({ doc, live = false }) {
  const paper = live && doc.current ? { ...documentSnapshot(doc), ...doc.current, number: doc.number, kind: doc.kind,
    issuer: doc.issuer, customer: doc.customer, title: doc.title, items: doc.items, payments: doc.payments,
    sessions: doc.sessions, memo: doc.memo, created: doc.created } : documentSnapshot(doc)
  return <div className="cm-paper">
    <div className="between">
      <img src="/brand/wordmark.svg" width="100" height="24" alt="Backpiece" />
      <strong>{paper.kind.toUpperCase()}<br />{paper.number || 'DRAFT'}</strong>
    </div>
    <div>
      <h3>{paper.issuer}</h3>
      {paper.location && <p>{paper.location}</p>}
      <p>For {paper.customer}{paper.created && ` · ${day(paper.created)}`}{live && ' · live balances'}</p>
      <p>{paper.title}</p>
      {sections(paper).map(([heading, rows]) => <section key={heading}>
        <h4>{heading}</h4>
        {rows.map(([label, value, strong], i) => <div key={i} className={strong ? 'between cm-total' : 'between'}>
          <span>{label}</span><span>{money(value)}</span>
        </div>)}
      </section>)}
      {paper.memo && <p>{paper.memo}</p>}
      <p>USD{!paper.settlement && ' · Applied amounts are included in payment history.'}</p>
    </div>
  </div>
}

export function Preview({ doc, close }) {
  return <Modal title={doc.number} onClose={close}>
    <div className="stack cm">
      <DownloadPDF doc={doc} />
      <Status doc={doc} />
      <Paper doc={doc} />
    </div>
  </Modal>
}

function Compose({ kind, project, projects, close, issued }) {
  const { s, me } = useApp()
  const [id, setId] = useState(project || projects[0]?.project)
  const quote = projects.find(p => p.project === id)
  const [items, setItems] = useState([])
  const [draft, setDraft] = useState(null)
  const issuer = useRef(null)
  const state = useAction()
  function preview(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    try {
      const input = {
        id, kind, issuer: fields.get('issuer'), memo: fields.get('memo'),
        discountCents: cents(fields.get('discount')), taxCents: cents(fields.get('tax')),
        items: items.length ? items.map(key => ({
          label: fields.get(`label-${key}`), amountCents: cents(fields.get(`amount-${key}`)),
        })) : undefined,
      }
      const doc = documentDraft(s.finance, s.users, input)
      state.setError('')
      setDraft({ doc, input: { ...input, totalCents: doc.totalCents, ledgerVersion: doc.ledgerVersion } })
    } catch (error) {
      state.setError(error.message)
    }
  }
  return <Modal title={draft ? `Preview ${kind}` : `New ${kind}`} onClose={close}>
    <div hidden={!!draft}>
      <form className="stack cm" onSubmit={preview}>
        {!project && <label>Project
          <select value={id} onChange={e => { setId(e.target.value); setItems([]); state.setError('') }}>
            {projects.map(p => <option key={p.project} value={p.project}>{p.title} · {money(p.priceCents)}</option>)}
          </select>
        </label>}
        <label>Artist or business name<input ref={issuer} name="issuer" maxLength={80} defaultValue={me.name} required /></label>
        <div className="cm-box stack" key={id}>
          <div className="between"><strong>{quote?.title}</strong><strong>{money(quote?.priceCents || 0)}</strong></div>
          <div className="cm-pair">
            <Amount label="Discount ($)" name="discount" />
            <Amount label="Tax ($)" name="tax" />
          </div>
          <small>Enter amounts already included in the quote. Payments and tips come from the ledger.</small>
          {items.map((key, index) => <div className="cm-item" key={key}>
            <label>Item {index + 1}<input name={`label-${key}`} maxLength={120} autoFocus required /></label>
            <Amount label="Amount ($)" name={`amount-${key}`} min=".01"
              defaultValue={index === 0 && quote ? dollars(quote.priceCents) : ''} required />
            <button className="icon-btn" type="button" aria-label={`Remove item ${index + 1}`}
              onClick={() => setItems(items.filter(k => k !== key))}><X size={16} /></button>
          </div>)}
          {items.length < 20 && <button className="btn ghost small" type="button"
            onClick={() => setItems([...items, crypto.randomUUID()])}>
            <Plus size={14} />{items.length ? 'Add line item' : 'Itemize quote'}
          </button>}
        </div>
        <label key={`memo-${id}`}>Client note<input name="memo" maxLength={240} placeholder="Optional terms or thank-you note" /></label>
        <Save state={state}>Preview {kind}</Save>
      </form>
    </div>
    {draft && <form className="stack cm" onSubmit={event => {
      event.preventDefault()
      state.submit('document', draft.input, result => issued(result.id))
    }}>
      <div className="between wrap">
        <button type="button" className="btn" autoFocus onClick={() => {
          state.setError('')
          setDraft(null)
          requestAnimationFrame(() => issuer.current?.focus())
        }}>Edit</button>
        <DownloadPDF doc={draft.doc} />
      </div>
      <Paper doc={draft.doc} />
      <small>Issuing saves a dated copy for you and the collector in this project. No email or payment is sent.</small>
      <Save state={state}>Issue {kind}</Save>
    </form>}
  </Modal>
}

export function Documents(props) {
  const { s, me } = useApp()
  const [dialog, setDialog] = useState(null)
  const filters = props.filters || props
  const { documents } = commercialReport(s.commercial, filters)
  const issued = s.commercial.documents.find(d => d.id === dialog?.id)
  const projects = s.finance?.projects.filter(p => billable(p) && (!filters.project || p.project === filters.project))
  const paid = projects?.filter(p => p.cashCents > 0)
  const create = me.role === 'artist' && !!projects?.length
  const close = () => setDialog(null)
  if (props.embedded && !create && !documents.length) return null
  return <section className="cm stack">
    <Description title="Invoices & receipts" actions={create && <div className="row wrap">
      <button className="btn ghost" onClick={() => setDialog({ kind: 'invoice' })}><FileText size={16} />New invoice</button>
      <button className="btn primary" disabled={!paid.length} onClick={() => setDialog({ kind: 'receipt' })}><ReceiptText size={16} />New receipt</button>
      {!paid.length && <small>Record a payment before issuing a receipt.</small>}
    </div>}>{props.embedded ? 'Project copies · visible to both participants' : 'Dated project records · download as PDF'}</Description>
    {documents.length ? <div className="cm-list">{[...documents].sort((a,b) => b.created.localeCompare(a.created)).map(d =>
      <button key={d.id} className="cm-line" onClick={() => setDialog({ id: d.id })}>
        <span><strong>{d.title}</strong><small>{d.kind === 'invoice' ? 'Invoice' : 'Receipt'} {d.number} · {day(d.created)}</small></span>
        <span>{money(d.current?.paidCents ?? d.paidCents)}
          <small>{money(d.current?.dueCents ?? d.dueCents)} due · {d.current?.paymentStatus || 'issued'}</small></span>
      </button>)}</div> : !props.embedded && <p className="cm-empty">{create ? 'No documents issued in this selection.' : 'Documents appear here after a project is quoted and billed.'}</p>}
    {dialog?.kind && <Compose kind={dialog.kind} project={filters.project} projects={dialog.kind === 'receipt' ? paid : projects}
      close={close} issued={id => setDialog({ id })} />}
    {issued && <Preview doc={issued} close={close} />}
  </section>
}

export function ProjectDocuments({ project }) {
  return <Documents embedded filters={{ project: project.id }} />
}
