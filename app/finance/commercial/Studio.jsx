'use client'
import { useState } from 'react'
import { LockKeyhole, Plus, ReceiptText, Users } from 'lucide-react'
import { Modal, useApp } from '../../ui'
import { today } from '../../../lib/finance/expenses.mjs'
import { formatCents as money } from '../../../lib/finance/money.mjs'
import { commercialReport } from '../../../lib/finance/studio.mjs'
import { Amount, cents, Description, dollars, Save, useAction } from './controls'
import { Preview } from './Documents'
import { day, studioReceipt } from './pdf.mjs'

const models = { independent: 'Independent', booth: 'Booth rent', percentage: 'Percentage', hybrid: 'Rent + percentage' }

function Terms({ previous, close }) {
  const { s, me } = useApp()
  const [model, setModel] = useState(previous?.model || 'percentage')
  const studios = s.studios.filter(st => st.members.some(m => m.artist === me.id))
  const state = useAction()
  function submit(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    state.submit('agreement', () => ({
      previous: previous?.id, model, studio: data.studio, date: data.date, cadence: data.cadence,
      rentCents: cents(data.rent), basisPoints: cents(data.rate), tips: !!data.tips, refunds: !!data.refunds,
      deposits: !!data.deposits, prepaid: !!data.prepaid,
    }), close)
  }
  return <Modal title={previous ? 'New agreement version' : 'Set arrangement'} onClose={close}>
    <form className="cm stack" onSubmit={submit}>
      <label>Arrangement
        <select value={model} onChange={e => setModel(e.target.value)}>
          {Object.entries(models).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {model !== 'independent' && <>
        <label>Studio
          <select name="studio" required defaultValue={previous?.studio || studios[0]?.id || ''}>
            {!studios.length && <option value="">Join a studio roster first</option>}
            {studios.map(st => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
        </label>
        <small>Applies to your work during this agreement, excluding projects assigned to other studios.</small>
      </>}
      {!previous && <label>Effective from
        <input name="date" type="date" min="2000-01-01" max={today()} defaultValue={today()} required />
      </label>}
      {['booth', 'hybrid'].includes(model) && <div className="cm-pair">
        <Amount name="rent" label="Booth rent ($)" required min=".01" defaultValue={previous?.rentCents ? dollars(previous.rentCents) : ''} />
        <label>Frequency<select name="cadence" defaultValue={previous?.cadence || 'monthly'}>
          <option value="monthly">Monthly</option><option value="weekly">Weekly</option>
        </select></label>
      </div>}
      {['percentage', 'hybrid'].includes(model) && <>
        <Amount name="rate" label="Studio commission (%)" min=".01" max="100" required
          defaultValue={previous?.basisPoints ? dollars(previous.basisPoints) : '30'} />
        <fieldset className="cm-box stack">
          <legend>Commission on delivered work</legend>
          {[['deposits', 'Include applied deposits'], ['prepaid', 'Include redeemed Hour Bank value'],
            ['tips', 'Include tips'], ['refunds', 'Reduce commission for refunds']].map(([name, label]) =>
            <label key={name} className="check">
              <input type="checkbox" name={name} defaultChecked={previous?.[name] ?? (name !== 'tips')} />{label}
            </label>)}
          <small>Held deposits and unused prepaid time never count as earned work.</small>
        </fieldset>
      </>}
      <p className="muted">{previous ? 'Starts now. Earlier terms are kept. ' : ''}
        Private until you choose to share this version with the studio.</p>
      <Save state={state}>Save arrangement</Save>
    </form>
  </Modal>
}

function Settlement({ term, dueCents, close }) {
  const state = useAction()
  const refund = dueCents < 0
  return <Modal title={refund ? 'Record studio credit' : 'Record settlement'} onClose={close}>
    <form className="cm stack" onSubmit={event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      state.submit('settle', () => ({
        agreement: term.id, expectedCents: dueCents, amountCents: cents(values.get('amount')), method: values.get('method'),
      }), close)
    }}>
      <p>Version {term.version} · {money(Math.abs(dueCents))} due to {refund ? 'you' : 'the studio'} across all dates.</p>
      <Amount name="amount" label={refund ? 'Received ($)' : 'Paid ($)'} min=".01" max={dollars(Math.abs(dueCents))}
        defaultValue={dollars(Math.abs(dueCents))} required />
      <label>Method<select name="method">
        <option value="cash">Cash</option><option value="card">Card</option>
        <option value="transfer">Transfer</option><option value="other">Other</option>
      </select></label>
      <small>Only log a transfer that already happened. This does not move money or create another expense.</small>
      <Save state={state}>Record {refund ? 'credit' : 'payment'}</Save>
    </form>
  </Modal>
}

function Version({ term, owner, filters }) {
  const { s } = useApp()
  const state = useAction()
  const [dialog, setDialog] = useState('')
  const close = () => setDialog('')
  const account = owner ? term.artist : term.studio
  const name = s.users.find(u => u.id === account)?.name
  const all = commercialReport(s.commercial, { agreement: term.id })
  const range = commercialReport(s.commercial, { ...filters, agreement: term.id })
  return <article className="cm-box stack">
    <div className="between wrap">
      <div>
        <small>Version {term.version} · {day(term.effective)} – {term.end ? day(term.end) : 'present'}</small>
        <h3>{name && `${name} · `}{models[term.model]}</h3>
      </div>
      {term.studio && <span className="row cm-status">
        {term.shared ? <Users size={15} /> : <LockKeyhole size={14} />}{term.shared ? 'Shared' : 'Private'}
      </span>}
    </div>
    {term.studio && <>
      <p className="muted">{!!term.rentCents && `${money(term.rentCents)} ${term.cadence} rent. `}
        {!!term.basisPoints && `${term.basisPoints / 100}% of service${term.tips ? ' and tips' : ', excluding tips'}. ${
          term.deposits ? 'Applied deposits included.' : 'Deposits excluded.'} ${
          term.prepaid ? 'Redeemed time included.' : 'Prepaid time excluded.'} ${
          term.refunds ? 'Refunds reduce the split.' : 'Refunds do not change the split.'}`}</p>
      <div className="cm-pair">
        <div><small>Selected period · {owner ? 'earned' : 'deducted'}</small><strong className="cm-figure">{money(range.studioCents)}</strong></div>
        <div><small>{all.dueCents < 0 ? 'Credit' : 'Due'} · all dates</small><strong className="cm-figure">{money(Math.abs(all.dueCents))}</strong></div>
      </div>
      <details>
        <summary>Period activity · {money(range.settledCents)} settled</summary>
        {!range.shares.length && !range.settlements.length && <p className="muted">No entries in this period.</p>}
        {[...range.shares, ...range.settlements].sort((a, b) => b.created.localeCompare(a.created)).map(r =>
          <div className="cm-line" key={r.id}>
            <span>{r.method ? `Settlement · ${r.method}` : r.rentCents ? 'Booth rent' : 'Commission'}
              <small>{day(r.created)}{r.method && ` · ${r.id.slice(0, 8).toUpperCase()}`}</small></span>
            {r.method ? <button className="btn ghost small" onClick={() => setDialog(studioReceipt(r, term.version))}>
              <ReceiptText size={15} />Receipt · {money(r.amountCents)}
            </button> : <strong>{money(r.amountCents)}</strong>}
          </div>)}
      </details>
      {!owner && <div className="row wrap">
        {!!all.dueCents && <button className="btn" onClick={() => setDialog('settle')}>
          <ReceiptText size={16} />Record settlement</button>}
        <button className="btn ghost" onClick={() => setDialog('access')}>{term.shared ? 'Stop sharing' : 'Share totals'}</button>
      </div>}
      {dialog === 'settle' && <Settlement term={term} dueCents={all.dueCents} close={close} />}
      {dialog?.settlement && <Preview doc={dialog} close={close} />}
      {dialog === 'access' && <Modal title={term.shared ? 'Stop sharing?' : 'Share with studio?'} onClose={close}>
        <form className="cm stack" onSubmit={e => {
          e.preventDefault()
          state.submit('grant', { agreement: term.id, enabled: !term.shared }, close)
        }}>
          <p>{term.shared ? `${name} will lose access to version ${term.version} immediately.` :
            `${name} will see version ${term.version} terms, daily commission totals, rent and settlement receipts for the full agreement period. Clients, projects and expenses stay private.`}</p>
          <Save state={state}>{term.shared ? 'Revoke access' : 'Share this version'}</Save>
        </form>
      </Modal>}
    </>}
  </article>
}

export function Studio(props) {
  const { s, me } = useApp()
  const [open, setOpen] = useState(false)
  const owner = me.role === 'studio'
  const terms = s.commercial.agreements
  return <section className="cm stack">
    <Description title={owner ? 'Studio settlements' : 'Studio arrangements'} actions={!owner &&
      <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} />{terms.length ? 'New version' : 'Set arrangement'}</button>}>
      {owner ? 'Only agreements shared with you appear here.' : 'Track booth rent, service splits and payments.'}
    </Description>
    {!terms.length && <p className="cm-empty">{owner ? 'No artist has shared an agreement.' : 'Independent · You keep your full service earnings and tips.'}</p>}
    {[...terms].reverse().map(term => <Version key={term.id} term={term} owner={owner} filters={props.filters || props} />)}
    {open && <Terms previous={terms.at(-1)} close={() => setOpen(false)} />}
  </section>
}
