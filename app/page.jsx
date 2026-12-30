'use client'
import { useEffect, useRef, useState } from 'react'
import {
  House,
  Compass,
  Zap,
  Bookmark,
  CalendarDays,
  Layers,
  Clock3,
  BriefcaseBusiness,
  HeartPulse,
  Users,
  Plus,
  Bell,
  Search,
  Menu,
  ChevronDown,
  Settings,
  Store,
  ArrowRight,
  ChartNoAxesCombined,
  Feather,
  Check,
  Send,
  LogOut,
  SquarePen,
} from 'lucide-react'
import { AppContext, Avatar, Modal, Tabs, useApp } from './ui'
import useSessionRefresh from './useSessionRefresh'
import { FinancialRecovery, useFinancialDecision } from './FinancialRecovery'
import { isBundledClient } from '../lib/client-api.mjs'
import { ApplePushSync } from './ApplePush'
import SessionBanner, { OfflineBanner } from './SessionBanner'
import dynamic from 'next/dynamic'
import Wordmark from './Wordmark'
import Privacy, { InfoLinks, InviteField } from './Privacy'
import Gallery from './Gallery'
import Social from './Social'
import useKeyboardViewport from './useKeyboardViewport'
import Scheduling from './Scheduling'
const loading = () => (
  <p className="muted" role="status">
    Loading…
  </p>
)
const Projects = dynamic(() => import('./Projects'), { loading })
const Business = dynamic(() => import('./Business'), { loading })
const Finance = dynamic(() => import('./Finance'), { loading })
const Notifications = dynamic(() => import('./Notifications'), { loading })
const Payments = dynamic(() => import('./payments/Payments'), { loading })
const homeFor = (role) => (role === 'collector' ? 'feed' : 'workspace')

const mainNav = [
  ['feed', 'Home', House],
  ['discover', 'Discover', Compass],
  ['flash', 'Flash', Zap],
  ['boards', 'Saved', Bookmark],
  ['studios', 'Studios', Store],
  ['community', 'Community', Users],
]
const privateNav = [
  ['workspace', 'Workspace', BriefcaseBusiness],
  ['projects', 'Projects', Layers],
  ['schedule', 'Calendar', CalendarDays],
  ['bank', 'Hour Bank', Clock3],
  ['aftercare', 'Aftercare', HeartPulse],
  ['assistant', 'Assistant', Feather],
  ['finance', 'Finance', ChartNoAxesCombined],
  ['payments', 'Payments', Clock3],
]
const business = ['workspace', 'assistant', 'studios', 'studio']
const projects = ['projects', 'project', 'consult', 'claim', 'schedule', 'bank', 'aftercare']
const social = ['messages', 'profile', 'settings', 'create', 'boards', 'board', 'community']
const sections = [
  'feed',
  'discover',
  'flash',
  'post',
  'finance',
  'payments',
  'privacy',
  'notifications',
  ...business,
  ...projects,
  ...social,
]
const roles = {
  collector: 'Collector',
  artist: 'Artist',
  studio: 'Studio owner',
}

function Account({ close }) {
  const { me, s, go, act, page, id, modal } = useApp()
  const [mode, setMode] = useState(modal === 'join' ? 'Sign in' : 'Demo')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const registering = mode === 'Create account'
  async function enter(type, data) {
    if (busy) return
    setBusy(true)
    const result = await act(type, data, setError)
    setBusy(false)
    if (result) {
      close()
      const shared = type !== 'demo' && ['post', 'profile'].includes(page) && id.length === 36
      go(shared ? page + '/' + id : homeFor(result.role || data.role || 'collector'))
    }
  }
  return (
    <Modal title={s.demo ? 'Explore Backpiece' : 'Your account'} onClose={close}>
      <InfoLinks />
      {!s.demo ? (
        <div className="stack">
          <div className="row">
            <Avatar user={me} />
            <div>
              <strong>{me.name}</strong>
              <p className="muted">
                @{me.handle} · {roles[me.role]}
              </p>
            </div>
          </div>
          <button className="btn" onClick={() => go('settings')}>
            <SquarePen size={17} /> Edit profile
          </button>
          <button className="btn" onClick={() => go('privacy')}>
            Privacy & safety
          </button>
          <button className="btn ghost" onClick={() => enter('demo', { role: 'collector' })}>
            <LogOut size={17} />
            Sign out to demo
          </button>
        </div>
      ) : (
        <div className="stack">
          <Tabs
            options={['Demo', 'Sign in', 'Create account']}
            value={mode}
            onChange={(m) => {
              setError('')
              setMode(m)
            }}
          />
          {mode === 'Demo' ? (
            <>
              <p className="muted">
                Try each side of the same booking. Your demo is saved on the server for this browser,
                separate from registered accounts. Use fictional data only.
              </p>
              {Object.keys(roles).map((role) => {
                const user = s.users.find((u) => u.id === role)
                return (
                  <button
                    key={role}
                    className="between account-option"
                    disabled={busy}
                    onClick={() => enter('demo', { role })}
                  >
                    <span className="row">
                      <Avatar user={user} size={46} />
                      <span>
                        <strong>{roles[role]}</strong>
                        <small>{user.name}</small>
                      </span>
                    </span>
                    {me.id === role ? <Check color="var(--accent)" /> : <ArrowRight size={18} />}
                  </button>
                )
              })}
              <button className="btn primary" onClick={() => setMode('Create account')}>
                Create your account
              </button>
            </>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                enter(registering ? 'register' : 'login', Object.fromEntries(new FormData(e.currentTarget)))
              }}
            >
              {registering && (
                <>
                  <InviteField />
                  <label>
                    Account type
                    <select name="role">
                      {Object.keys(roles).map((r) => (
                        <option key={r} value={r}>
                          {roles[r]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Display name
                    <input name="name" required autoComplete="name" maxLength={60} />
                  </label>
                  <label>
                    Handle
                    <input
                      placeholder="your.name"
                      name="handle"
                      autoCapitalize="none"
                      required
                      pattern="[a-zA-Z0-9_.]{3,30}"
                    />
                  </label>
                  <label>
                    Location
                    <input name="location" placeholder="Denver, CO" />
                  </label>
                </>
              )}
              <label>
                Email
                <input type="email" name="email" autoComplete="email" required />
              </label>
              <label>
                Password
                <input
                  type="password"
                  autoComplete={registering ? 'new-password' : 'current-password'}
                  name="password"
                  minLength={10}
                  required
                  placeholder="At least 10 characters"
                />
              </label>
              {registering && (
                <label className="check">
                  <input type="checkbox" required name="adult" value="yes" /> I’m 18 or older. Only test
                  payments are available.
                </label>
              )}
              <button className="btn primary" disabled={busy}>
                {busy ? 'One moment…' : mode}
              </button>
              {!registering && (
                <button type="button" className="text-link" onClick={() => go('privacy/recover')}>
                  Forgot password?
                </button>
              )}
            </form>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
const parentRoute = { project: 'projects', board: 'boards', studio: 'studios', claim: 'flash' }

function Nav({ sheet = false }) {
  const { me, s, page, go, open } = useApp()
  const allowed =
    me.role === 'collector'
      ? ['projects', 'schedule', 'bank', 'aftercare', 'payments']
      : me.role === 'studio'
        ? ['workspace', 'schedule', 'finance']
        : ['workspace', 'projects', 'schedule', 'bank', 'assistant', 'finance', 'payments']
  function group(items) {
    return items.map(([route, name, Icon]) => {
      const current = (parentRoute[page] || page) === route
      return (
        <button
          key={route}
          className={'navlink ' + (current ? 'selected' : '')}
          aria-current={current ? 'page' : undefined}
          onClick={() => go(route)}
        >
          <Icon size={21} />
          {name}
        </button>
      )
    })
  }
  return (
    <nav className={'navigation' + (sheet ? ' nav-sheet' : '')} aria-label="All sections">
      {!sheet && group(mainNav)}
      <div className="eyebrow">{me.role === 'collector' ? 'My tattoos' : 'Business'}</div>
      {group(privateNav.filter(([key]) => allowed.includes(key)))}
      {sheet && (
        <>
          <div className="eyebrow">Explore</div>
          {group(mainNav)}
        </>
      )}
      <div className="navfoot">
        <button className="navlink" onClick={() => go('settings')}>
          <Settings size={20} />
          Settings
        </button>
        <button
          className="row account-trigger"
          onClick={() => open('account')}
          aria-label={
            s.demo ? `Demo · ${roles[me.role]}` : `${me.name} · ${roles[me.role]}`
          }
        >
          <Avatar user={me} size={38} />
          <span>
            <strong>{me.name}</strong>
            <small>
              {s.demo ? 'Demo · ' : ''}
              {roles[me.role]}
            </small>
          </span>
          <ChevronDown size={16} />
        </button>
      </div>
    </nav>
  )
}
function Dock() {
  const { me, page, go, open, modal } = useApp()
  const destinations =
    me.role === 'collector'
      ? ['feed', 'discover', 'create', 'projects', 'menu']
      : ['workspace', me.role === 'artist' ? 'projects' : 'finance', 'create', 'schedule', 'menu']
  const items = [...mainNav, ...privateNav, ['create', 'Create', Plus], ['menu', 'Menu', Menu]]
  const current = parentRoute[page] || page
  return (
    <nav className="bottom mobile" aria-label="Quick access">
      {destinations.map((key) => {
        const [, label, Icon] = items.find(([route]) => route === key)
        const menu = key === 'menu'
        return (
          <button
            key={key}
            aria-current={current === key ? 'page' : undefined}
            aria-expanded={menu ? modal === 'menu' : undefined}
            aria-label={label}
            onClick={() => (menu ? open('menu') : go(key))}
            className={key === 'create' ? 'new-post' : ''}
          >
            <Icon size={22} />
            <span>{label}</span>
          </button>
        )
      })}
    </nav>
  )
}
function Header() {
  const { s, me, go, open, page, id } = useApp()
  const unread = s.notifications.filter((n) => !n.read)
  const [query, set] = useState('')
  useEffect(() => {
    set(page === 'discover' ? id : '')
  }, [page, id])
  return (
    <>
      <header className="bar">
        <div className="brand-area">
          <Wordmark onHome={() => go(homeFor(me.role))} />
        </div>
        <form
          className="searchbox desktop"
          onSubmit={(e) => {
            e.preventDefault()
            go('discover/' + encodeURIComponent(query))
          }}
        >
          <Search size={20} />
          <input
            aria-label="Search Backpiece"
            placeholder="Search tattoos, artists, studios..."
            value={query}
            onChange={(e) => set(e.target.value)}
          />
        </form>
        <div className="bar-actions row">
          {s.demo && (
            <button className="demo-pill row mobile" onClick={() => open('account')}>
              Demo
              <ChevronDown size={13} />
            </button>
          )}
          <button className="btn primary desktop" onClick={() => go('create')}>
            <Plus size={19} />
            Create
          </button>
          <button className="icon-btn" aria-label="Notifications" onClick={() => go('notifications')}>
            <Bell size={22} />
            {unread.some((n) => !n.route.startsWith('messages/')) && <i />}
          </button>
          <button className="icon-btn" aria-label="Messages" onClick={() => go('messages')}>
            <Send size={21} />
            {unread.some((n) => n.route.startsWith('messages/')) && <i />}
          </button>
          <button
            className="row top-profile"
            onClick={() => go('profile/' + me.id)}
            aria-label="My profile"
          >
            <Avatar user={me} size={36} />
          </button>
        </div>
      </header>
      <aside className="sidebar desktop">
        <Nav />
      </aside>
      <Dock />
    </>
  )
}
function Shell({ financialRecovery }) {
  useKeyboardViewport()
  const { me, go, page, id, modal, open } = useApp()
  const close = () => open('')
  const screens = {
    privacy: Privacy,
    schedule: Scheduling,
    notifications: Notifications,
    finance: me.role === 'collector' ? Payments : Finance,
    payments: me.role === 'studio' ? Finance : Payments,
  }
  const Screen =
    screens[page] ||
    (business.includes(page)
      ? Business
      : projects.includes(page)
        ? Projects
        : social.includes(page)
          ? Social
          : Gallery)
  return (
    <>
      <Header />
      <main>
        <OfflineBanner />
        <SessionBanner />
        <div key={page + '/' + id + '/' + me.id} className={'content page-' + page}>
          {financialRecovery}
          <Screen />
        </div>
      </main>
      {modal === 'menu' && (
        <Modal title={<Wordmark variant="menu" onHome={() => go(homeFor(me.role))} />} onClose={close}>
          <Nav sheet />
        </Modal>
      )}
      {['account', 'join'].includes(modal) && <Account close={close} />}
    </>
  )
}
export default function Page() {
  const [route, setRoute] = useState('feed'),
    [notice, show] = useState(''),
    [modal, open] = useState('')
  const timer = useRef()
  const decision = useFinancialDecision()
  const { s, viewer, act, error, recovery, acknowledge, reconnect } = useSessionRefresh(toast, () => {
    decision.cancel()
    show('')
    setRoute('feed')
    go('feed')
  }, decision.ask)
  const [page, rawId = ''] = route.split('/')
  let id = rawId
  try {
    id = decodeURIComponent(rawId)
  } catch {}
  const me = s?.users.find((u) => u.id === s.me)
  useEffect(() => {
    if (s && new URLSearchParams(location.search).has('join')) {
      if (s.demo) open('join')
      history.replaceState(null, '', '/' + location.hash)
    }
    show('')
  }, [me?.id])
  function go(path) {
    open('')
    location.hash = path
    window.scrollTo(0, 0)
  }
  function toast(text) {
    clearTimeout(timer.current)
    show(text)
    timer.current = setTimeout(() => show(''), 3600)
  }
  useEffect(() => {
    function navigate() {
      const route = location.hash.slice(1)
      setRoute(route === 'analytics' ? 'finance' : sections.includes(route.split('/')[0]) ? route : 'feed')
      open('')
      window.scrollTo(0, 0)
    }
    navigate()
    window.addEventListener('hashchange', navigate)
    if (!isBundledClient() && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
    return () => {
      window.removeEventListener('hashchange', navigate)
    }
  }, [])
  if (!s)
    return (
      <main className="splash stack">
        <Wordmark variant="auth" />
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button type="button" className="btn" onClick={() => reconnect()}>
              Reconnect
            </button>
            <button type="button" className="text-link" onClick={() => location.reload()}>
              Reload app
            </button>
          </>
        ) : (
          <p className="muted">Connecting to Backpiece…</p>
        )}
      </main>
    )
  return (
    <AppContext.Provider key={viewer} value={{ s, me, page, id, go, act, toast, modal, open, recovery, reconnect }}>
      <ApplePushSync />
      <Shell financialRecovery={<FinancialRecovery items={recovery} acknowledge={acknowledge} refresh={() => act('open')} />} />
      {decision.dialog}
      {notice && (
        <div
          role="status"
          className="toast"
          popover="manual"
          ref={(el) => {
            if (el && !el.matches(':popover-open')) el.showPopover?.()
          }}
        >
          {notice}
        </div>
      )}
    </AppContext.Provider>
  )
}
