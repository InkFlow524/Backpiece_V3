'use client'
import { useEffect, useState } from 'react'
import { Shield, ShieldCheck, Ellipsis, LockKeyhole, ChevronRight, EyeOff } from 'lucide-react'
import { Modal, useApp, Avatar, BpImg } from './ui'
import Wordmark from './Wordmark'
import { InfoContent, infoTitles } from './BetaInfo'
import { createOwnerCommitment } from '../lib/privacy/owner-commitment.mjs'
import './privacy.css'

export function InfoLinks() {
  const [topic, setTopic] = useState('')
  // Keep forms, credentials and the current route in place in the web view.
  function show(event, key) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    setTopic(key)
  }
  return (
    <div className="row wrap" onCancel={(event) => event.stopPropagation()}>
      {Object.entries(infoTitles).map(([key, label]) => (
        <a key={key} className="text-link" style={{ minHeight: 44 }} href={`/${key}`} rel="noreferrer"
          aria-haspopup="dialog" onClick={(event) => show(event, key)}>{label}</a>
      ))}
      {topic && (
        <Modal title={infoTitles[topic]} onClose={() => setTopic('')}>
          <InfoContent topic={topic} />
          <button type="button" className="btn" style={{ marginTop: 20 }} onClick={() => setTopic('')}>Go back</button>
        </Modal>
      )}
    </div>
  )
}

export function InviteField() {
  return (
    <label>
      Invitation code
      <input name="invite" type="password" autoComplete="off" required maxLength={80} placeholder="One-time code" />
      <small>Use the email address your invitation was issued for.</small>
    </label>
  )
}

function Current() {
  return <label>Current password<input name="current" type="password" required autoComplete="current-password" maxLength={128} /></label>
}
function Password() {
  return <label>New password<input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" placeholder="At least 10 characters" /></label>
}
function Email() {
  return <label>Email address<input type="email" name="email" required maxLength={254} autoComplete="email" /></label>
}
function Code({ label }) {
  return <label>{label}<input type="password" name="code" autoComplete="one-time-code" maxLength={80} required /></label>
}

function Action({ type, fields, label, children, onDone, primary, secret }) {
  const { act } = useApp()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    setBusy(true)
    setError('')
    setToken('')
    const result = await act(type, { ...Object.fromEntries(new FormData(form)), ...fields }, setError)
    setBusy(false)
    if (result) {
      if (type !== 'privacy.settings') form.reset()
      if (secret && result.token) setToken(result.token)
      onDone?.(result)
    }
  }
  return (
    <form className="stack bp-privacy-form" onSubmit={submit}>
      {children}
      <button className={'btn small ' + (primary ? 'primary' : 'ghost')} disabled={busy}>
        {busy ? 'Please wait…' : label}
      </button>
      {error && <p role="alert" className="error">{error}</p>}
      {token && (
        <div className="bp-secret stack" role="status">
          <strong>{secret}</strong>
          <code>{token}</code>
          <small>Shown once. Save it before leaving this screen.</small>
          <button type="button" className="text-link" onClick={() => setToken('')}>Hide permanently</button>
        </div>
      )}
    </form>
  )
}

function Panel({ title, children }) {
  return <section className="stack bp-privacy-panel"><h2>{title}</h2>{children}</section>
}

export function SafetyActions({ user, post, message, comment, story }) {
  const { me, go } = useApp()
  const [mode, setMode] = useState('')
  if (!user || user.id === me.id || user.unavailable) return null
  const kind = post ? 'post' : message ? 'message' : comment ? 'comment' : story ? 'story' : 'user'
  const target = post || message || comment || story || user
  const close = () => setMode('')
  return (
    <>
      <button type="button" className="icon-btn" aria-label={`Safety options for ${kind} by ${user.name}`} onClick={() => setMode('options')}>
        <Ellipsis size={18} />
      </button>
      {mode && (
        <Modal title={`@${user.handle}`} onClose={close}>
          {mode === 'options' && (
            <div className="stack">
              <button className="btn" onClick={() => setMode('report')}>Report {kind === 'user' ? 'member' : kind}</button>
              <button className="btn ghost" onClick={() => setMode('block')}>Block member</button>
            </div>
          )}
          {mode === 'report' && (
            <Action type="privacy.report" fields={{ kind, target: target.id }} label="Submit report" primary onDone={close}>
              <label>What happened?<textarea name="reason" required maxLength={500} placeholder="Describe the issue without sensitive personal details." /></label>
              <p className="muted">Moderators receive your reason and a short excerpt (text, or a photo label for image reports). They won’t receive your other conversations or unrelated private images.</p>
            </Action>
          )}
          {mode === 'block' && (
            <Action type="privacy.block" fields={{ user: user.id }} label="Confirm block" primary onDone={() => { close(); go('privacy/safety') }}>
              <p>You won’t see each other’s profiles, posts or messages while signed in. Shared project records stay on file. Follows, shared stories and studio connections will be removed.</p>
              <p className="muted">Public links can still be opened signed out. Choose Members only to turn them off.</p>
            </Action>
          )}
        </Modal>
      )}
    </>
  )
}

function OwnerSetup() {
  const { go } = useApp()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pair, setPair] = useState(null)
  useEffect(() => () => setPair(null), [])
  async function generate(e) {
    e.preventDefault()
    if (busy || pair) return
    setBusy(true)
    setError('')
    try {
      setPair(await createOwnerCommitment(email))
      setEmail('')
    } catch (err) {
      setError(err.message || 'Enter a valid email address.')
    } finally {
      setBusy(false)
    }
  }
  function wipe() {
    setPair(null)
    setEmail('')
    setError('')
    go('privacy')
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text) } catch {}
  }
  const until = pair && new Date(pair.expiry * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="bp-privacy stack bp-setup">
      <Wordmark variant="auth" />
      <h1>Host owner setup</h1>
      <p className="muted">For the person deploying Backpiece once. Phone testers never need this screen. Everything here stays in this tab until you leave — nothing is saved locally or sent to the server.</p>
      {!pair ? (
        <Panel title="Generate a commitment">
          <p className="muted">Choose the email you will register with. You will get two separate secrets: one for secure host configuration only, and one private invitation for account redemption within 72 hours. Generating them does <strong>not</strong> make anyone an owner; the host must set the commitment, and only one account can claim it.</p>
          <form className="stack bp-privacy-form" onSubmit={generate}>
            <label>Intended owner email<input type="email" name="email" required maxLength={254} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Please wait…' : 'Generate locally'}</button>
            {error && <p role="alert" className="error">{error}</p>}
          </form>
        </Panel>
      ) : (
        <>
          <Panel title="1 · Host secure config">
            <p className="muted">Give this line to whoever manages deployment secrets (Cursor app secrets, environment variables, etc.). It is a <strong>commitment</strong> (expiry + SHA-256 digest), not the invitation. Pasting the digest into a signup form will not work.</p>
            <div className="bp-secret stack" role="status">
              <code>{pair.envLine}</code>
              <div className="row">
                <button type="button" className="btn small" onClick={() => copy(pair.envLine)}>Copy host line</button>
                <small>Valid until {until}</small>
              </div>
            </div>
          </Panel>
          <Panel title="2 · Private invitation">
            <p className="muted">Shown once. Store in a password manager or paper — not email, chat, or screenshots shared widely. Use it when you create an account with <strong>{pair.email}</strong> or redeem under Privacy → Account.</p>
            <div className="bp-secret stack" role="status">
              <label>Private invitation<input type="password" readOnly value={pair.code} autoComplete="off" onFocus={(e) => e.target.select()} /></label>
              <button type="button" className="btn small" onClick={() => copy(pair.code)}>Copy invitation</button>
            </div>
          </Panel>
          <button type="button" className="btn ghost" onClick={wipe}>Clear and return to Privacy</button>
        </>
      )}
      <button type="button" className="text-link" onClick={() => pair ? wipe() : go('privacy')}>Back to Privacy & safety</button>
    </div>
  )
}

function Recovery() {
  const { s, go, open } = useApp()
  const [done, setDone] = useState(false)
  return (
    <div className="bp-privacy stack bp-recovery">
      <Wordmark variant="auth" />
      <h1>Recover your account</h1>
      <InfoLinks />
      {!s.demo || done ? (
        <Panel title={done ? 'Password reset' : 'You’re signed in'}>
          <p>{done ? 'Other sessions and recovery keys have been revoked.' : 'You can change your password in Account, or sign out before using a recovery code.'}</p>
          <button className="btn primary" onClick={() => done ? open('join') : go('privacy/account')}>{done ? 'Sign in' : 'Account settings'}</button>
        </Panel>
      ) : (
        <>
          {s.account.mail ? (
            <Panel title="Request a code">
              <p className="muted">Only verified email addresses can receive a reset code. Codes expire after 30 minutes.</p>
              <Action type="account.recover" label="Request email"><Email /></Action>
            </Panel>
          ) : <p className="muted">Email delivery is off. Use the recovery key you saved while signed in. No key? Keep any signed-in device connected.</p>}
          <Panel title="Choose a new password">
            <Action type="account.reset" label="Reset password" primary onDone={() => setDone(true)}>
              <Email /><Code label="Recovery key or email code" /><Password />
            </Action>
          </Panel>
          <button className="text-link" onClick={() => open('join')}>Back to sign in</button>
        </>
      )}
    </div>
  )
}

function Account() {
  const { s, go, open } = useApp()
  const a = s.account
  const pending = s.privacy.deletion
  const timeline = s.privacy.deletionTimeline
  return (
    <>
      {s.demo ? (
        <Panel title="Demo account">
          <p className="muted">Your demo has no password or email. Practice privacy controls here, or use an invitation to create a separate account.</p>
          <button className="btn" onClick={() => open('join')}>Sign in or register</button>
          <button className="text-link" onClick={() => go('privacy/recover')}>Recover a registered account</button>
        </Panel>
      ) : (
        <>
          <Panel title="Email verification">
            <strong>{a.email}</strong>
            {a.verified ? <p className="row"><ShieldCheck size={18}/> Email verified</p> : (
              <>
                {a.mail ? <Action type="account.verification" label="Send verification code" /> :
                  <p className="muted">Unverified · Email delivery is off. No message has been sent. Save a recovery key below.</p>}
                <Action type="account.verify" label="Verify email"><Code label="Verification code" /></Action>
              </>
            )}
          </Panel>
          {a.bootstrap && <Panel title="Redeem owner invitation">
            <Action type="account.owner" label="Redeem owner invitation"><InviteField /><Current /></Action>
          </Panel>}
          <Panel title="Recovery key">
            <p className="muted">A one-use alternative to email, valid for one year. Keep it in your password manager. Creating a key replaces your previous one.</p>
            <Action type="account.backup" label="Create recovery key" secret="Private recovery key · never share it"><Current /></Action>
          </Panel>
          <Panel title="Password & devices">
            <p className="muted">{a.devices} active {a.devices === 1 ? 'session' : 'sessions'}. Changing your password signs out other devices and revokes your recovery key.</p>
            <Action type="account.password" label="Change password"><Current /><Password /></Action>
            {a.devices > 1 && <Action type="account.devices" label="Sign out other devices"><Current /></Action>}
          </Panel>
        </>
      )}
      {s.account.admin && (
        <Panel title="Moderation access">
          <p className="muted">Review reports, photo takedowns, and deletion requests. Do not share queue details outside your operator team.</p>
          <button type="button" className="btn" onClick={() => go('privacy/review')}>Open review queue</button>
        </Panel>
      )}
      <Panel title={pending === 'completed' ? 'Account erased' : pending ? 'Deletion pending' : 'Request account deletion'}>
        {timeline && (
          <p className="muted">
            Status: <strong>{timeline.status}</strong>
            {timeline.requested && <> · requested {new Date(timeline.requested).toLocaleString()}</>}
            {timeline.updated && timeline.updated !== timeline.requested &&
              <> · last update {new Date(timeline.updated).toLocaleString()}</>}
          </p>
        )}
        <p className="muted">{pending === 'completed' ? 'Your profile and social content were erased. Studio payment records tied to completed work may remain anonymized for bookkeeping.' :
          pending ? 'Your profile is hidden. Complete erasure below with your password, or cancel to restore visibility.' :
          'We’ll hide your profile and remove community showcases, entries and badges. Those removals cannot be undone. After requesting deletion, complete erasure in this screen when you are ready. Project payment records needed for bookkeeping may remain anonymized.'}</p>
        <Action type={pending ? 'account.cancelDeletion' : 'account.delete'} label={pending ? 'Cancel request' : 'Request deletion'}>
          {!s.demo && <Current />}
          <label className="check"><input type="checkbox" required />I confirm this {s.demo ? 'demo ' : ''}request.</label>
        </Action>
        {pending && pending !== 'completed' && !s.demo && (
          <Action type="account.erase" label="Complete erasure" primary>
            <Current />
            <label className="check"><input type="checkbox" required />I understand my profile and social content will be erased; anonymized payment records may remain.</label>
          </Action>
        )}
      </Panel>
    </>
  )
}

function Visibility() {
  const { s, go } = useApp()
  const { profile, inbox, photos } = s.privacy
  const [photo, setPhoto] = useState()
  return (
    <>
      <Panel title="Who can reach you">
        <Action type="privacy.settings" label="Save privacy settings" primary key={`${profile}:${inbox}`}>
          <label>Profile & public posts
            <select name="profile" defaultValue={profile}>
              <option value="public">Public · including shared links</option>
              <option value="members">Members only · disable public links</option>
            </select>
          </label>
          <small>Followers-only and private posts keep their own restrictions. Anyone can follow a visible profile.</small>
          <label>Messages and new booking requests
            <select name="inbox" defaultValue={inbox}>
              <option value="everyone">All members</option>
              <option value="following">People I follow</option>
              <option value="closed">No one</option>
            </select>
          </label>
        </Action>
        <button className="text-link" onClick={() => go('notifications')}>Notification permissions <ChevronRight size={15} /></button>
      </Panel>
      <Panel title="Photo permissions">
        <p className="muted">Uploads are private until you share them. Withdraw a photo to remove access across posts, profiles, messages, project records and showcases. This can’t recall copies already saved.</p>
        {photos.length ? (
          <div className="bp-photos">
            {photos.map((item, index) => (
              <button key={item.id} disabled={!!item.withdrawn} onClick={() => setPhoto(item)}>
                <BpImg src={item.src} loading="lazy" alt={`Upload ${index + 1}`} />
                <span>{item.withdrawn ? 'Withdrawn' : 'Withdraw'}</span>
              </button>
            ))}
          </div>
        ) : <small>No personal uploads yet. Private receipts are never shared.</small>}
        {photo && (
          <Modal title="Withdraw photo?" onClose={() => setPhoto()}>
            <Action type="privacy.withdraw" fields={{ id: photo.id }} label="Withdraw sharing" primary onDone={() => setPhoto()}>
              <BpImg className="bp-withdraw" src={photo.src} alt="Selected upload" />
              <p>This permanently restricts access to you. Posts using it will become private and affected showcases will be removed.</p>
            </Action>
          </Modal>
        )}
      </Panel>
    </>
  )
}

function Safety() {
  const { s, me } = useApp()
  const { blocks, reports } = s.privacy
  const [query, search] = useState('')
  const choices = s.users.filter((u) => !u.unavailable && u.id !== me.id && `${u.name} @${u.handle}`.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <Panel title="Report or block">
        <label>Find a member<input type="search" placeholder="Name or @handle" value={query} onChange={(e) => search(e.target.value)} /></label>
        {choices.slice(0, 6).map((u) => <div key={u.id} className="between"><span className="row"><Avatar size={32} user={u} />@{u.handle}</span><SafetyActions user={u} /></div>)}
        {!choices.length && <small>No matching members.</small>}
      </Panel>
      <Panel title="Blocked members">
        {!blocks.length && <small>No members blocked.</small>}
        {blocks.map((b) => <div key={b.id} className="between"><span>@{b.label}</span><Action type="privacy.unblock" fields={{ user: b.user }} label="Unblock" /></div>)}
      </Panel>
      <Panel title="Your reports">
        {!reports.length && <small>No reports submitted.</small>}
        {reports.map((r) => <p key={r.id}>{r.kind} · {r.status === 'open' ? 'Awaiting review' : r.status}</p>)}
      </Panel>
    </>
  )
}

function Review() {
  const { s, go } = useApp()
  const { queue, deletions, mediaQueue } = s.privacy
  return (
    <>
      {!s.demo && (
        <Panel title="Evaluation invitations">
          <p className="muted">Create a one-use code for a specific address. Share it privately with that evaluator only. Issuing a new code replaces the previous one. Nothing is emailed automatically.</p>
          <button type="button" className="text-link" onClick={() => go('privacy/setup')}>
            Prepare first owner invite (browser helper, no server save)
          </button>
          <Action type="account.invite" label="Create invitation" secret="Invitation · valid for 72 hours" primary><Email /><Current /></Action>
          <details><summary>Revoke an unused invitation</summary>
            <Action type="account.revokeInvite" label="Revoke invitation"><Email /><Current /></Action>
          </details>
        </Panel>
      )}
      <Panel title="Public photo review">
        <p className="muted">Member uploads need approval before they appear on the public feed or lightweight share pages. Catalog and demo imagery is unchanged.</p>
        {!mediaQueue?.length && <small>No photos awaiting approval.</small>}
        {mediaQueue?.map((r) => (
          <article key={r.id} className="stack">
            <strong>{r.title}</strong>
            <p className="muted">Member {r.owner.slice(0, 8)} · post {r.postId?.slice(0, 8) || 'profile'}</p>
            <div className="row">
              <Action type="privacy.reviewMedia" fields={{ id: r.id, decision: 'approved' }} label="Approve" primary />
              <Action type="privacy.reviewMedia" fields={{ id: r.id, decision: 'rejected' }} label="Reject" />
            </div>
          </article>
        ))}
      </Panel>
      <Panel title="Moderation">
        {!queue.length && <small>No reports to review.</small>}
        {queue.map((r) => (
          <article key={r.id} className="stack">
            <strong>{r.kind} · {r.status}</strong>
            <p>{r.excerpt}</p><p className="muted">Reason: {r.reason}</p>
            <div className="row">
              {r.status === 'open' && <>
                <Action type="privacy.moderate" fields={{ id: r.id, status: 'hidden' }} label="Hide" />
                <Action type="privacy.moderate" fields={{ id: r.id, status: 'dismissed' }} label="Dismiss" />
              </>}
              {r.status === 'hidden' && <Action type="privacy.moderate" fields={{ id: r.id, status: 'restored' }} label="Restore" />}
            </div>
          </article>
        ))}
      </Panel>
      <Panel title="Deletion reviews">
        <p className="muted">Members finish erasure in Account. Use here only if you are completing erasure on their behalf after retention checks.</p>
        {!deletions.length && <small>No pending requests.</small>}
        {deletions.map((r) => (
          <article className="stack" key={r.id}>
            <p>{r.owner} · {r.status}</p>
            {r.status === 'requested' && <Action type="privacy.reviewDeletion" fields={{id: r.id}} label="Start review" />}
            {r.status === 'reviewing' && <Action type="privacy.completeDeletion" fields={{id: r.id}} label="Approve account erasure" primary />}
          </article>
        ))}
      </Panel>
    </>
  )
}

export default function Privacy() {
  const { id, s, go } = useApp()
  if (id === 'setup') return <OwnerSetup />
  if (id === 'recover') return <Recovery />
  const tabs = { visibility: 'Visibility', safety: 'Safety', account: 'Account', ...(s.account.admin && { review: 'Review' }) }
  const current = Object.hasOwn(tabs, id) ? id : 'visibility'
  return (
    <div className="bp-privacy stack">
      <div className="row"><Shield size={26} /><h1>Privacy & safety</h1></div>
      <InfoLinks />
      {s.demo && <small className="row"><LockKeyhole size={16} />Private demo · Use the studio role to practice moderation.</small>}
      {s.privacy.hidden && <p className="row"><EyeOff size={17} />Your profile is hidden {s.privacy.deletion ? 'pending deletion review.' : 'by moderation.'}</p>}
      <nav aria-label="Privacy sections" className="bp-privacy-nav">
        {Object.entries(tabs).map(([key, name]) => <button key={key} aria-current={current === key ? 'page' : undefined} onClick={() => go(`privacy/${key}`)}>{name}</button>)}
      </nav>
      {current === 'visibility' ? <Visibility /> : current === 'safety' ? <Safety /> : current === 'review' ? <Review /> : <Account />}
    </div>
  )
}
