import { useMemo, useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { useApp, Modal } from '../ui'
import {
  dateLabel, intervals, journal, metricValue, outstandingIssuedInvoices, rangeLabel, snapshot, taxEstimate,
} from '../../lib/finance-reports.mjs'
import { Transactions } from './transactions'

const artistGroups = {
  'Income & cash': ['grossSalesCents', 'cashCents', 'earnedCents', 'tipCents', 'refundCents', 'depositReceivedCents'],
  'Balances & obligations': ['balanceCents', 'outstandingCents', 'depositCents', 'bankMinutes', 'bankCents', 'paymentHeldCents', 'obligationCents'],
  'Costs & profit': ['feeCents', 'commissionCents', 'rentCents', 'expenseCents', 'operatingProfitCents', 'takeHomeCents'],
  'Sessions & bookings': ['sessions', 'billableMinutes', 'averageSessionCents', 'effectiveHourlyCents', 'upcomingMinutes', 'scheduledCents'],
}
const studioGroups = {
  'Shared studio income': ['commissionCents', 'rentCents', 'studioCents', 'settledCents'],
  'Studio position': ['dueCents', 'expenseCents', 'operatingProfitCents'],
}
const metrics = {
  grossSalesCents: ['Gross sales', 'Gross value of recorded services, adjusted for corrections.'],
  cashCents: ['Cash collected', 'All payment methods, including tips and prepayments, net of refunds and before fees.'],
  earnedCents: ['Earned service revenue', 'Work delivered, including redeemed time and completion charges. Excludes tips and unearned advances.'],
  tipCents: ['Tips', 'Tips received, net of refunds and corrections.'],
  refundCents: ['Refunds', 'Amounts returned to clients. Corrections are separate ledger entries.'],
  depositReceivedCents: ['Deposits collected', 'New deposits less corrections. Applied deposits are not additional cash.'],
  balanceCents: ['Remaining quote', 'Agreed price not yet paid at period end. Not an invoice until you issue IN-*.'],
  outstandingCents: ['Outstanding client balances', 'Delivered work still unpaid at period end, not issued invoice totals. See Reports → Outstanding invoices for IN-*.'],
  depositCents: ['Unapplied deposits', 'Deposits still held at period end after refunds and applications.'],
  bankMinutes: ['Prepaid Hour Bank hours', 'Unused minutes at period end, including time adjustments.'],
  bankCents: ['Hour Bank value', 'Remaining prepaid value at period end, using the original purchase rates.'],
  paymentHeldCents: ['Other advances', 'Payments not yet earned, excluding deposits and Hour Bank balances.'],
  obligationCents: ['Total held', 'Unapplied deposits, unused prepaid time and other advances at period end.'],
  feeCents: ['Processing fees', 'Fees recorded on ledger entries, net of corrections.'],
  commissionCents: ['Studio commissions', 'Commissions accrued under the agreements in effect when services were delivered.'],
  rentCents: ['Booth rent', 'Rent accrued on each agreement’s schedule, independent of settlement date.'],
  expenseCents: ['Business expenses', 'Recorded expenses, including recurring occurrences.'],
  operatingProfitCents: ['Estimated operating profit', 'Earned services less processing fees, studio commissions, booth rent and business expenses.'],
  takeHomeCents: ['Estimated artist take-home', 'Operating profit plus tips, before any optional reserve. This is not a payout.'],
  sessions: ['Completed sessions', 'Sessions logged, net of corrections.'],
  billableMinutes: ['Billable hours completed', 'Recorded service time, not just time redeemed from the Hour Bank.'],
  averageSessionCents: ['Average revenue per session', 'Earned service revenue divided by completed sessions.'],
  effectiveHourlyCents: ['Effective hourly earnings', 'Earned service revenue divided by completed billable hours, before costs.'],
  upcomingMinutes: ['Upcoming booked hours', 'Confirmed future bookings starting in this period.'],
  scheduledCents: ['Future scheduled revenue', 'Projected service value of scheduled work in this period. Not yet earned.'],
  studioCents: ['Accrued income', 'Authorized commission and rent accruals. Settlement does not count as a second sale.'],
  settledCents: ['Settlements received', 'Recorded transfers from artists under shared agreements.'],
  dueCents: ['Change in amount due', 'Accrued income less settlements in this period. Excludes the opening balance.'],
}
const name = (key) => metrics[key][0]

function Change({ current, previous }) {
  if (!previous && !current) return <small>—</small>
  const delta = current - previous
  const percent = Math.abs(delta / previous) * 100
  return <small className="fin-change">{!previous ? 'New' : !delta ? '0%' :
    `${delta > 0 ? '+' : '−'}${percent < .1 ? '<0.1' : +percent.toFixed(1)}%`}</small>
}

function Trend({ range, metric }) {
  const { s, me } = useApp()
  const [selected, select] = useState(null)
  const points = useMemo(() => {
    const byMonth = ['quarter', 'year'].includes(range.period)
    return intervals(range, byMonth ? 'month' : undefined).map((bin) => ({
      ...bin, totals: snapshot(s, me, bin).totals,
      tick: byMonth ? dateLabel(bin.from, { month: 'short' }) : bin.label,
    }))
  }, [s, me, range])
  const values = points.map((point) => point.totals[metric])
  const high = Math.max(...values, 0)
  const low = Math.min(...values, 0)
  const span = high - low || 1
  const index = selected ?? values.findIndex((v) => Math.abs(v) === Math.max(high, -low))
  const point = points[index]
  const label = (bin) => /\d (AM|PM)$/.test(bin.label)
    ? `${bin.label} – ${dateLabel(bin.to, { hour: 'numeric' })}` : rangeLabel(bin)
  return (
    <div className="fin-trend">
      <div className="fin-plot" style={{ '--zero': `${100 * -low / span}%` }} role="group" aria-label={`${name(metric)} trend`}>
        {points.map((bin, i) => (
          <button key={bin.from} aria-pressed={i === index}
            aria-label={`${label(bin)}: ${metricValue(metric, values[i])}`} onClick={() => select(i)}>
            <i style={{ height: `${Math.abs(values[i]) * 100 / span}%`, bottom: `${100 * (Math.min(values[i], 0) - low) / span}%` }}/>
            <span aria-hidden>{points.length <= 7 || i % 2 === 0 ? bin.tick : ''}</span>
          </button>
        ))}
      </div>
      <div aria-live="polite" className="between fin-readout">
        {point && <><span>{label(point)}</span><strong>{metricValue(metric, values[index])}</strong></>}
      </div>
    </div>
  )
}

function Sources({ metric, data, range, rows }) {
  const { s, me, go } = useApp()
  const stock = artistGroups['Balances & obligations'].includes(metric)
  const scheduled = ['scheduledCents', 'upcomingMinutes'].includes(metric)
  const ratio = ['effectiveHourlyCents', 'averageSessionCents'].includes(metric) ? 'earnedCents' : ''
  if (!stock && !scheduled) {
    const matches = rows.filter((r) => r[ratio || metric] || (ratio && (r.billableMinutes || r.sessions)))
    return <Transactions rows={matches} metric={ratio || metric} compact />
  }
  const key = metric === 'scheduledCents' ? 'scheduledCents' : metric === 'upcomingMinutes' ? 'upcomingMinutes' : metric
  const items = (stock ? data.projects : data.bookings).filter((p) => p[key])
  if (!items.length) return <p className="muted">No contributing {stock ? 'balances' : 'bookings'}.</p>
  const history = stock ? journal(s, me, snapshot(s, me, { to: range.to })) : []
  const issued = metric === 'balanceCents' ? outstandingIssuedInvoices(s, me, { to: range.to }) : []
  return <>
    {metric === 'balanceCents' && issued.length > 0 && <div className="stack fin-invoices" aria-label="Issued invoice balances">
      <h4 className="eyebrow">Issued invoices with balance</h4>
      {issued.map((row) => <details key={row.id} className="fin-source">
        <summary><span>{row.projectName}<small>{row.number} · {row.paymentStatus}{row.stale ? ' · ledger updated' : ''}</small></span>
          <b>{metricValue('dueCents', row.dueCents)}</b><ChevronDown size={15}/></summary>
        <p className="muted">Live through {rangeLabel({ from: range.from, to: range.to })}. Issued due was {metricValue('dueCents', row.issuedDueCents)}.</p>
      </details>)}
    </div>}
    {items.map((item) => {
    const project = data.projects.find((p) => p.project === item.project)
    return <details key={item.id} className="fin-source">
      <summary><span>{project?.title}<small>{stock ? 'Project history' : dateLabel(item.start)}</small></span>
        <b>{metricValue(metric, item[key])}</b><ChevronDown size={15}/></summary>
      <button className="text-link" onClick={() => go(`project/${item.project}`)}>Open project <ArrowUpRight size={15}/></button>
      {stock && <Transactions compact rows={history.filter((r) => r.project === item.project && r.cashCents != null)}/>}
    </details>
  })}</>
}

export function Overview({ data, previous, range, rows, reserve, setReserve }) {
  const { me } = useApp()
  const artist = me.role === 'artist'
  const groups = artist ? artistGroups : studioGroups
  const keys = Object.values(groups).flat()
  const main = artist ? 'takeHomeCents' : 'operatingProfitCents'
  const [metric, setMetric] = useState(main)
  const [detail, show] = useState('')
  const [editing, edit] = useState(false)
  const t = data.totals
  const highlights = artist ? ['cashCents', 'earnedCents', 'obligationCents', 'outstandingCents']
    : ['studioCents', 'settledCents', 'dueCents', 'expenseCents']
  const compare = (key) => <Change current={t[key]} previous={previous[key]}/>
  const empty = !rows.length && !keys.some((key) => t[key])
  const estimate = taxEstimate(t[main], reserve ?? 0)
  return <>
    <div className="fin-overview">
      <section className="fin-hero panel">
        <div className="between">
          <label className="fin-select">{name(metric)} <ChevronDown size={16}/>
            <select aria-label="Trend metric" value={metric} onChange={(e) => setMetric(e.target.value)}>
              {keys.map((key) => <option key={key} value={key}>{name(key)}</option>)}
            </select>
          </label>
          <button className="icon-btn" aria-label={`View ${name(metric)} sources`} onClick={() => show(metric)}><ArrowUpRight size={21}/></button>
        </div>
        <button className="fin-amount" onClick={() => show(metric)}>{metricValue(metric, t[metric])}</button>
        <div className="fin-compare">{compare(metric)} vs {metricValue(metric, previous[metric])} · {rangeLabel(range.previous)}</div>
        {empty ? <div className="fin-empty">
          <h3>No activity this period</h3>
          <p>{artist ? 'Your first project entry or expense will appear here.' : 'Shared artist totals and your studio expenses will appear here.'}</p>
        </div> : <Trend key={metric + range.from + range.to} metric={metric} range={range}/>}
      </section>
      <div className="fin-highlights">
        {highlights.map((key) => <button key={key} onClick={() => show(key)}>
          <span>{name(key)}</span><strong>{metricValue(key, t[key])}</strong>
          <span className="between">{compare(key)} <ArrowUpRight size={16}/></span>
        </button>)}
      </div>
    </div>
    <button className="fin-reserve between" onClick={() => edit(true)}>
      <span className="row"><SlidersHorizontal size={16}/> Tax reserve</span>
      <span>{reserve == null ? 'Set an estimate' : `${reserve / 100}% · ${metricValue('reserveCents', estimate)} estimated`}</span>
      <ChevronRight size={16}/>
    </button>
    <div className="between wrap fin-heading"><h2>Breakdown</h2><small>Compared with {rangeLabel(range.previous)}</small></div>
    <div className="fin-groups">
      {Object.entries(groups).map(([heading, list]) => <section key={heading}>
        <h3 className="eyebrow">{heading}</h3>
        {list.map((key) => <button className="fin-line" key={key} onClick={() => show(key)}>
          <span>{name(key)}</span>{compare(key)}<strong>{metricValue(key, t[key])}</strong><ChevronRight size={15}/>
        </button>)}
      </section>)}
    </div>
    {detail && <Modal title={name(detail)} onClose={() => show('')}>
      <div className="stack fin-detail">
        <div>
          <strong className="fin-detail-total">{metricValue(detail, t[detail])}</strong>
          <div className="fin-compare">{compare(detail)} vs {metricValue(detail, previous[detail])} · {rangeLabel(range.previous)}</div>
        </div>
        <p className="muted">{!artist && detail === main ? 'Authorized commission and rent accruals less studio expenses.' : metrics[detail][1]}</p>
        <button className="btn ghost" onClick={() => { setMetric(detail); show(''); window.scrollTo(0, 0) }}>Show trend <ArrowUpRight size={15}/></button>
        <h3>Sources · {rangeLabel(range)}</h3>
        <Sources metric={detail} data={data} range={range} rows={rows}/>
      </div>
    </Modal>}
    {editing && <ReserveModal income={t[main]} artist={artist} rate={reserve} save={setReserve} close={() => edit(false)}/>}
  </>
}

function ReserveModal({ income, artist, rate, save, close }) {
  const [value, setValue] = useState(rate == null ? '' : String(rate / 100))
  const valid = /^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) <= 100
  const points = valid ? Math.round(Number(value) * 100) : 0
  const estimate = taxEstimate(income, points)
  function apply(result) {
    save(result)
    close()
  }
  return <Modal title="Estimated tax reserve" onClose={close}>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid) apply(points) }}>
      <p className="muted">For planning only, not tax advice. Applies to positive {artist ? 'artist take-home' : 'operating profit'} for this period. No money moves.</p>
      <label>Set aside (%)<input type="number" min="0" max="100" step="0.01" required inputMode="decimal"
        value={value} onChange={(e) => setValue(e.target.value)}/></label>
      {valid && <>
        <div className="between"><span>Reserve estimate</span><b>{metricValue('reserveCents', estimate)}</b></div>
        <div className="between"><span>After reserve</span><b>{metricValue('netCents', income - estimate)}</b></div>
      </>}
      <small>Included in profit & loss exports until you leave Finance. Your ledger is unchanged.</small>
      <button className="btn primary" disabled={!valid}>Apply estimate</button>
      {rate != null && <button className="btn ghost" type="button" onClick={() => apply(null)}>Remove estimate</button>}
    </form>
  </Modal>
}
