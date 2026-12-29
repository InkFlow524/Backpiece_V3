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
import { AppContext, Avatar, Modal, Tabs, useApp, relative } from './ui'
import Gallery from './Gallery'
import Social from './Social'
import Projects from './Projects'
import Business from './Business'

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
  ['analytics', 'Insights', ChartNoAxesCombined],
]
const business = ['workspace', 'assistant', 'analytics', 'studios', 'studio']
const projects = ['projects', 'project', 'consult', 'claim', 'schedule', 'bank', 'aftercare']
const social = ['messages', 'profile', 'settings', 'create', 'boards', 'board', 'community']
const sections = ['feed', 'discover', 'flash', 'post', ...business, ...projects, ...social]
const roles = { collector: 'Collector', artist: 'Artist', studio: 'Studio owner' }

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
      go(shared ? page + '/' + id : type === 'demo' && data.role === 'studio' ? 'workspace' : 'feed')
    }
  }
  return (
    <Modal title={s.demo ? 'Explore Backpiece' : 'Your account'} onClose={close}>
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
                Try each side of the same booking. Your demo is private to this browser and separate from
                registered accounts.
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
                  <input type="checkbox" required /> I’m 18 or older and understand that payments are simulated.
                </label>
              )}
              <button className="btn primary" disabled={busy}>
                {busy ? 'One moment…' : mode}
              </button>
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
function Nav() {
  const { me, s, page, id, go, open } = useApp()
  const allowed =
    me.role === 'collector'
      ? ['projects', 'schedule', 'bank', 'aftercare']
      : me.role === 'studio'
        ? ['workspace', 'schedule']
        : ['workspace', 'projects', 'schedule', 'bank', 'assistant', 'analytics']
  function group(items) {
    return items.map(([route, name, Icon]) => (
      <button key={route} className={'navlink ' + (route === page ? 'selected' : '')} onClick={() => go(route)}>
        <Icon size={21} />
        {name}
      </button>
    ))
  }
  return (
    <nav className="navigation">
      {group(mainNav)}
      <div className="eyebrow">{me.role === 'collector' ? 'My tattoos' : 'Business'}</div>
      {group(privateNav.filter(([key]) => allowed.includes(key)))}
      <div className="navfoot">
        <button className="navlink" onClick={() => go('settings')}>
          <Settings size={20} />
          Settings
        </button>
        <button className="row account-trigger" onClick={() => open('account')}>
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
          <button className="icon-btn mobile" aria-label="Menu" onClick={() => open('menu')}>
            <Menu />
          </button>
          <button className="brand" onClick={() => go('feed')}>
            Backpiece
          </button>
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
          <button className="icon-btn" aria-label="Notifications" onClick={() => open('notifications')}>
            <Bell size={22} />
            {unread.some((n) => !n.route.startsWith('messages/')) && <i />}
          </button>
          <button className="icon-btn" aria-label="Messages" onClick={() => go('messages')}>
            <Send size={21} />
            {unread.some((n) => n.route.startsWith('messages/')) && <i />}
          </button>
          <button
            className="row desktop top-profile"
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
      <nav className="bottom mobile">
        {[...mainNav.slice(0, 2), ['create', 'Create', Plus], mainNav[2], ['profile/' + me.id, 'Profile']].map(
          ([key, label, Icon]) => (
            <button
              key={key}
              aria-label={label}
              onClick={() => go(key)}
              className={(key === page ? 'current ' : '') + (key === 'create' ? 'new-post' : '')}
            >
              {Icon ? <Icon size={24} /> : <Avatar user={me} size={27} />}
            </button>
          ),
        )}
      </nav>
    </>
  )
}
function Shell() {
  const { s, me, go, act, page, id, modal, open, toast } = useApp()
  const close = () => open('')
  return (
    <>
      <Header />
      <main>
        <div key={page + '/' + id + '/' + me.id} className={'content page-' + page}>
          {business.includes(page) ? (
            <Business />
          ) : projects.includes(page) ? (
            <Projects />
          ) : social.includes(page) ? (
            <Social />
          ) : (
            <Gallery />
          )}
        </div>
      </main>
      {modal === 'menu' && (
        <Modal title="Backpiece" onClose={close}>
          <Nav />
        </Modal>
      )}
      {['account', 'join'].includes(modal) && <Account close={close} />}
      {modal === 'notifications' && (
        <Modal title="Notifications" onClose={close}>
          <div className="stack">
            {s.notifications.length ? (
              <button className="text-link" onClick={() => act('notifyRead')}>
                Mark all as read
              </button>
            ) : (
              <p className="muted">You’re all caught up.</p>
            )}
            {s.notifications.map((n) => (
              <button
                key={n.id}
                className={'between notification ' + (n.read ? 'muted' : '')}
                onClick={() => {
                  act('notifyRead', { route: n.route })
                  go(n.route)
                }}
              >
                {n.text}
                <small>{relative(n.created)}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
export default function Page() {
  const [s, set] = useState(null),
    [route, setRoute] = useState('feed'),
    [notice, show] = useState(''),
    [modal, open] = useState(''),
    [error, setError] = useState('')
  const timer = useRef(),
    serial = useRef(0),
    active = useRef(false)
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
  async function act(type, fields = {}, onError = toast) {
    const reading = type === 'open'
    if (reading && active.current) return
    if (!reading && active.current) {
      onError('Please wait for your last change to save.')
      return null
    }
    const request = ++serial.current
    if (!reading) active.current = true
    try {
      const response = await fetch('/api', {
        method: 'POST',
        headers: { 'X-Backpiece': '1', ...(type === 'upload' ? {} : { 'Content-Type': 'application/json' }) },
        body: type === 'upload' ? fields : JSON.stringify({ ...fields, type, actor: me?.id }),
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error || 'Could not load Backpiece.')
      if (request === serial.current) {
        set(data.state)
        setError('')
      }
      if (data.result.message) toast(data.result.message)
      return data.result
    } catch (e) {
      onError(e.message || 'Check your connection and try again.')
      return null
    } finally {
      if (!reading) active.current = false
    }
  }
  useEffect(() => {
    function navigate() {
      const route = location.hash.slice(1)
      setRoute(sections.includes(route.split('/')[0]) ? route : 'feed')
      open('')
      window.scrollTo(0, 0)
    }
    navigate()
    if (!serial.current) act('open', {}, setError)
    const refresh = () => {
      if (!document.hidden) act('open', {}, () => {})
    }
    const interval = setInterval(refresh, 16000)
    window.addEventListener('hashchange', navigate)
    window.addEventListener('focus', refresh)
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
    return () => {
      clearInterval(interval)
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  if (!s)
    return (
      <div className="splash stack">
        <div className="brand">Backpiece</div>
        {error ? (
          <>
            <p>{error}</p>
            <button className="btn" onClick={() => location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <span />
        )}
      </div>
    )
  return (
    <AppContext.Provider value={{ s, me, page, id, go, act, toast, modal, open }}>
      <Shell />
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
