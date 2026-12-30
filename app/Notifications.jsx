'use client'
import { useState } from 'react'
import {
  Bell, CalendarDays, CheckCheck, Clock3, HeartPulse, Inbox, Layers, Mail, MessageCircle,
  Moon, ShieldCheck, Smartphone, Wallet, Zap, ChevronRight, FlaskConical, MonitorSmartphone,
} from 'lucide-react'
import { useApp, Tabs, relative } from './ui'
import { AppleDevices } from './ApplePush'
import { channels, topics, templates, renderNotice } from '../lib/notifications/catalog.mjs'
import './notifications.css'

const icons = {
  inbox: Inbox, email: Mail, sms: Smartphone, push: MonitorSmartphone, apns: Smartphone, messages: MessageCircle,
  bookings: CalendarDays, payments: Wallet, projects: Layers, care: HeartPulse, reminders: Clock3,
  flash: Zap, waitlist: CalendarDays, account: ShieldCheck,
}
function SymbolIcon({ name }) {
  const Icon = icons[name] || Bell
  return <span className="nn-icon"><Icon aria-hidden size={19} /></span>
}

function date(time, zone) {
  return new Date(time).toLocaleString('en-US', {
    timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
}

function InboxTab({ change }) {
  const { s, go, act } = useApp()
  const { settings, planned, ready } = s.notificationCenter
  const [unread, setUnread] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const fresh = s.notifications.filter(n => !n.read)
  const list = unread ? fresh : s.notifications
  const live = Object.keys(ready).filter(key => ready[key] && settings.channels[key]).map(key => channels[key])
  const apple = s.notificationCenter.apple
  if (apple?.ready && apple.devices.length) live.push('Apple notifications')
  async function read(n) {
    if (busy) return
    setBusy(true)
    fail('')
    const ok = n?.read || await act('notifyRead', n ? { route: n.route } : {}, fail)
    setBusy(false)
    if (n && ok) go(n.route)
  }
  return <div className="nn-columns">
    <section className="stack">
      <div className="between wrap">
        <div className="nn-filters">
          <button aria-pressed={!unread} onClick={() => setUnread(false)}>All</button>
          <button aria-pressed={unread} onClick={() => setUnread(true)}>Unread · {fresh.length}</button>
        </div>
        {fresh.length > 0 && <button className="text-link" onClick={() => read()} disabled={busy}>
          <CheckCheck size={17} /> Mark all read
        </button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="nn-list">
        {list.map(n => <button key={n.id} onClick={() => read(n)} disabled={busy}
          className={'nn-notice' + (n.read ? '' : ' nn-new')}>
          <SymbolIcon name={templates[n.kind]?.[0] || (n.route.startsWith('messages/') && 'messages')} />
          <span><strong>{n.text}</strong>{n.body && <small>{n.body}</small>}</span>
          <small>{!n.read && <i aria-label="Unread" />} {relative(n.created)}</small>
        </button>)}
        {!list.length && <div className="empty stack">
          <CheckCheck size={30} />
          <h2>{unread ? 'All caught up' : 'Your inbox is clear'}</h2>
          <p>New activity will appear here.</p>
        </div>}
      </div>
    </section>
    <aside className="stack">
      <div className="panel stack">
        <h3 className="row"><Clock3 size={18} /> Scheduled reminders</h3>
        {planned.slice(0, 5).map(n => <button key={n.id} onClick={() => go(n.route)} className="between nn-planned">
          <span>{templates[n.kind][1]}<small>{date(n.due, settings.zone)}</small></span>
          <ChevronRight size={15} />
        </button>)}
        {!planned.length && <p className="muted">No upcoming reminders. Set a lead time for your next visit.</p>}
        <button className="text-link" onClick={() => change('Settings')}>Adjust timing</button>
      </div>
      <div className="panel stack">
        <h3 className="row"><ShieldCheck size={18} /> {live.length ? 'Delivery enabled' : 'External delivery off'}</h3>
        <p className="muted">{live.length ? live.join(' · ') :
          s.demo ? 'Demo notifications stay in this workspace. No messages leave Backpiece.' :
            'Try a sample email, text or browser alert without contacting anyone.'}</p>
        <button className="btn ghost" onClick={() => change('Preview')}><FlaskConical size={16} /> Test a notification</button>
      </div>
    </aside>
  </div>
}

async function registerBrowser(key) {
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window))
    throw Error('Open in a browser that supports web push.')
  if (await Notification.requestPermission() !== 'granted') throw Error('Allow notifications in browser settings first.')
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.active) throw Error('Reload Backpiece to finish browser setup.')
  const binary = atob(key.replaceAll('-', '+').replaceAll('_', '/'))
  const applicationServerKey = Uint8Array.from(binary, char => char.charCodeAt(0))
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  return sub.toJSON()
}

function Toggle({ label, hint, value, set, disabled, icon }) {
  return <label className="nn-toggle">
    {icon && <SymbolIcon name={icon} />}
    <span>{label}{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" aria-label={label} checked={value} disabled={disabled}
      onChange={e => set(e.target.checked)} />
  </label>
}

function Settings() {
  const { s, act } = useApp()
  const { settings, ready, version, subscribed, pushKey } = s.notificationCenter
  // Overlay only edited fields on live settings. A refresh must not silently
  // change the optimistic lock captured with the user's first edit.
  const [pending, setPending] = useState(null)
  const conflict = pending && pending.version !== version
  const draft = { ...settings, channels: { ...settings.channels }, topics: { ...settings.topics } }
  for (const [path, value] of Object.entries(pending?.changes || {})) {
    const [key, field] = path.split('.')
    if (field) draft[key][field] = value
    else draft[key] = value
  }
  const [consent, confirm] = useState({})
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  function update(path, value) {
    const [key, field] = path.split('.')
    const changes = { ...pending?.changes, [path]: value }
    if (value === (field ? settings[key][field] : settings[key])) delete changes[path]
    setPending(Object.keys(changes).length ? { changes, version: pending?.version ?? version } : null)
  }
  function review(keep) {
    setPending(keep ? { ...pending, version } : null)
    confirm({})
    fail('')
  }
  const toggle = (group, key) => value => {
    update(`${group}.${key}`, value)
    if (group === 'channels') confirm({ ...consent, [key]: false })
  }
  const zones = [...new Set([draft.zone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') || ['America/Denver'])])]
  const hints = {
    inbox: 'Booking, message and project alerts in the bell.',
    email: ready.email ? 'Your verified account email.' : 'Requires verified email and an enabled provider.',
    sms: ready.sms ? 'Only an approved number can receive texts.' : 'Requires an approved number and provider.',
    push: ready.push ? (subscribed ? 'One browser connected.' : 'Connect this browser when saving.') : 'Requires web push setup.',
  }
  async function save(e) {
    e.preventDefault()
    if (busy || conflict) return
    setBusy(true)
    fail('')
    try {
      const subscribe = !s.demo && draft.channels.push && !subscribed
      const subscription = subscribe ? await registerBrowser(pushKey) : undefined
      const saved = await act(subscribe ? 'notifications.subscribe' : 'notifications.save',
        { settings: draft, consent, version: pending?.version ?? version, subscription }, fail)
      if (saved) review(false)
    } catch (e) {
      fail(e.message || 'Could not connect this browser.')
    } finally {
      setBusy(false)
    }
  }
  return <form className="stack" onSubmit={save}>
    <div className="nn-columns">
      <div className="stack">
        <section className="panel">
          <h3>Delivery channels</h3>
          {s.demo && <p className="muted">Demo only. External channels simulate delivery without using contact details.</p>}
          {Object.entries(channels).map(([key, label]) => {
            const external = key !== 'inbox'
            const on = draft.channels[key]
            const needConsent = on && external && (!settings.channels[key] || (key === 'sms' && settings.phone !== draft.phone))
            return <div key={key} className="nn-channel">
              <Toggle label={label} icon={key} value={on} set={toggle('channels', key)}
                hint={external && s.demo ? 'Preview only' : hints[key]}
                disabled={busy || (external && !s.demo && !ready[key] && !settings.channels[key])} />
              {key === 'sms' && on && !s.demo && <label>Approved mobile number with country code
                <input required disabled={busy} type="tel" autoComplete="tel" pattern="\+[1-9][0-9]{7,14}" value={draft.phone}
                  onChange={e => { update('phone', e.target.value); confirm({ ...consent, sms: false }) }} />
              </label>}
              {needConsent && <label className="check">
                <input type="checkbox" required disabled={busy} checked={!!consent[key]} onChange={e => confirm({ ...consent, [key]: e.target.checked })} />
                {s.demo ? `Simulate ${label} for my selected topics.` :
                  key === 'sms' ? 'I agree to recurring Backpiece texts for my selected topics. Frequency varies. Message and data rates may apply. Reply STOP to opt out.' :
                  `I agree to receive ${label} notifications for my selected topics.`}
              </label>}
            </div>
          })}
          <small>Turn a channel off and save to unsubscribe. Requested account security codes are separate.</small>
        </section>
        <AppleDevices disabled={busy} />
        <section className="panel">
          <h3>Topics</h3>
          {Object.entries(topics).map(([key, label]) =>
            <Toggle key={key} label={label} value={draft.topics[key]} set={toggle('topics', key)} disabled={busy} />)}
          <small>Social activity and private workspace reminders stay in the app.</small>
        </section>
      </div>
      <section className="panel stack">
        <h3 className="row"><Clock3 size={18} /> Reminder timing</h3>
        <label>Before consultations & appointments
          <select disabled={busy} value={draft.leadHours} onChange={e => update('leadHours', Number(e.target.value))}>
            {[1, 2, 4, 12, 24, 48, 72].map(n => <option key={n} value={n}>{n} hour{n > 1 && 's'} before</option>)}
          </select>
        </label>
        <label>Healed photo check-in
          <select disabled={busy} value={draft.healDays} onChange={e => update('healDays', Number(e.target.value))}>
            {[21, 30, 45, 60, 90].map(n => <option key={n} value={n}>{n} days after your last session</option>)}
          </select>
        </label>
        <label>Time zone
          <select disabled={busy} value={draft.zone} onChange={e => update('zone', e.target.value)}>
            {zones.map(zone => <option key={zone}>{zone}</option>)}
          </select>
        </label>
        <Toggle icon="quiet" label="Quiet hours" disabled={busy} value={draft.quiet} set={value => update('quiet', value)} />
        {draft.quiet && <div className="pair">
          <label>From<input type="time" required disabled={busy} value={draft.from} onChange={e => update('from', e.target.value)} /></label>
          <label>Until<input type="time" required disabled={busy} value={draft.until} onChange={e => update('until', e.target.value)} /></label>
        </div>}
        <small className="row"><Moon size={17} />Quiet hours defer new alerts. Visit reminders are skipped if the visit would already have started.</small>
      </section>
    </div>
    <div className="nn-save between wrap">
      {conflict ? <div className="stack">
        <p role="alert">Settings changed on another device. Your edits are still shown. Review them before saving.</p>
        <div className="row wrap">
          <button type="button" className="text-link" disabled={busy} onClick={() => review(true)}>Keep my edits</button>
          <button type="button" className="text-link" disabled={busy} onClick={() => review(false)}>Discard my edits</button>
        </div>
      </div> : error ? <p role="alert" className="error">{error}</p> : <small>Changes apply to future alerts.</small>}
      <button className="btn primary" disabled={busy || !!conflict}>{busy ? 'Saving…' : 'Save settings'}</button>
    </div>
  </form>
}

function Preview() {
  const { act } = useApp()
  const [channel, choose] = useState('email')
  const [kind, select] = useState('appointment')
  const [sample, show] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const account = templates[kind][0] === 'account'
  const { title, body } = sample || renderNotice(kind)
  async function test() {
    if (busy) return
    fail('')
    setBusy(true)
    show(await act('notifications.preview', { channel, kind }, fail))
    setBusy(false)
  }
  return <div className="nn-columns nn-preview">
    <div className="panel stack">
      <h2>Test a notification</h2>
      <p className="muted">Preview the copy with sample data. No account details, live codes or external delivery.</p>
      <label>Event
        <select value={kind} disabled={busy} onChange={e => {
          show(null)
          select(e.target.value)
          if (templates[e.target.value][0] === 'account') choose('email')
        }}>
          {Object.entries(templates).map(([key, [, title]]) => <option key={key} value={key}>{title}</option>)}
        </select>
      </label>
      <label>Channel
        <select value={channel} disabled={busy || account} onChange={e => { show(null); choose(e.target.value) }}>
          {Object.entries(channels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button className="btn primary" disabled={busy} onClick={test}><FlaskConical size={16} /> Run preview</button>
      {error && <p role="alert" className="error">{error}</p>}
      {sample && <small role="status">{account ? 'Test complete. Security previews are never logged.' : 'Test saved to history. Nothing was sent.'}</small>}
    </div>
    <section className={'nn-stage nn-' + channel}>
      <span className="eyebrow">{channels[channel]} · Sample</span>
      <div className="nn-sample stack">
        <div className="row"><SymbolIcon name={channel} /><strong>Backpiece</strong><small>Now</small></div>
        <h3>{title}</h3>
        <p>{body}</p>
        {account ? <div className="nn-code">• • • • • •</div> :
          channel === 'email' ? <><strong>Open Backpiece →</strong><small>Unsubscribe from Backpiece email notifications</small></> :
          channel === 'sms' ? <small>Reply STOP to opt out.</small> : null}
      </div>
    </section>
  </div>
}

function History() {
  const { s } = useApp()
  const { settings, history } = s.notificationCenter
  const labels = { inbox: 'In-app', preview: 'Preview', sending: 'Sending · unconfirmed', queued: 'Queued',
    accepted: 'Provider accepted', failed: 'Failed', cancelled: 'Cancelled', consent: 'Preference' }
  return <div className="stack">
    <p className="muted">Your latest 60 events. Provider acceptance doesn’t confirm delivery.</p>
    {!history.length && <p>Run a preview or update your delivery channels to start your history.</p>}
    <div className="nn-list">{history.map(row => {
      const planned = ['inbox', 'queued', 'preview'].includes(row.status) && Date.parse(row.due) > Date.now()
      const text = row.status === 'consent' ? `Delivery turned ${row.kind}` : templates[row.kind][1]
      return <div key={row.id} className="nn-notice">
        <SymbolIcon name={row.channel} />
        <span><strong>{text}</strong><small>{row.channel === 'apns' ? 'Apple notifications' : channels[row.channel]} · {date(planned ? row.due : row.created, settings.zone)}</small></span>
        <small>{planned ? (row.status === 'preview' ? 'Preview only' : 'Scheduled') : labels[row.status]}</small>
      </div>
    })}</div>
  </div>
}

export default function Notifications() {
  const { s } = useApp()
  const [tab, change] = useState('Inbox')
  if (!s.notificationCenter) return <p>Reload to open notifications.</p>
  return <div className="nn-center stack">
    <h1>Notifications</h1>
    <Tabs options={['Inbox', 'Settings', 'Preview', 'History']} value={tab} onChange={change} />
    {tab === 'Inbox' && <InboxTab change={change} />}
    {tab === 'Settings' && <Settings />}
    {tab === 'Preview' && <Preview />}
    {tab === 'History' && <History />}
  </div>
}
