'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Globe2,
  Lock,
  MapPin,
  Plus,
  Send,
  ImagePlus,
  SquarePen,
} from 'lucide-react'
import { useApp, Avatar, Byline, Name, Follow, Modal, Tabs, Empty, Upload, relative } from './ui'
import { Grid, BoardForm, Share } from './Gallery'

function Publish() {
  const { me, s, id, act, go } = useApp()
  const [projectId, materialId] = id.split('~')
  const project = s.projects.find((p) => p.id === projectId)
  const source = project?.materials.find((m) => m.id === materialId && m.author === me.id && !m.private)
  const [kind, select] = useState(['progress', 'healed', 'work'].includes(source?.kind) ? source.kind : 'work')
  const [image, set] = useState(source?.image || '')
  const stages =
    project?.materials.filter(
      (m) =>
        kind !== 'flash' &&
        m.author === me.id &&
        m.kind === 'progress' &&
        !m.private &&
        m.image !== image &&
        m.image.startsWith('/api/media/'),
    ) || []
  const [edition, choose] = useState('exclusive')
  const [saving, save] = useState(false)
  async function submit(e) {
    e.preventDefault()
    save(true)
    const data = new FormData(e.currentTarget)
    const a = Object.fromEntries(data)
    if (stages.length) {
      a.sequence = data.getAll('stage')
      a.project = project.id
    }
    const result = await act('create', {
      ...a,
      image,
      kind,
      price: Number(a.price),
      deposit: Number(a.deposit),
      limit: edition === 'exclusive' ? 1 : edition === 'repeat' ? 0 : Number(a.limit),
    })
    save(false)
    if (result) go('post/' + result.id)
  }
  return (
    <div className="stack">
      <h1>New post</h1>
      <form onSubmit={submit} className="editor">
        <div className="editor-photo">
          <Upload label={image ? 'Change image' : 'Upload artwork'} value={image} onChange={set} />
        </div>
        <div className="stack">
          <label>
            Post type
            <select value={kind} onChange={(e) => select(e.target.value)}>
              <option value="work">Finished tattoo</option>
              <option value="progress">In progress</option>
              <option value="healed">Healed work</option>
              {me.role === 'artist' && <option value="flash">Flash design</option>}
            </select>
          </label>
          <label>
            Title
            <input
              name="title"
              placeholder="Name this piece"
              defaultValue={project?.title}
              required
              maxLength={90}
            />
          </label>
          <label>
            Caption
            <textarea rows={3} name="caption" placeholder="Tell the story behind this piece…" maxLength={1200} />
          </label>
          <div className="pair">
            <label>
              Style
              <input name="style" required placeholder="Blackwork" defaultValue={project?.style} />
            </label>
            <label>
              Placement
              <input name="placement" required placeholder="Forearm" defaultValue={project?.placement} />
            </label>
          </div>
          {kind === 'flash' ? (
            <>
              <div className="pair">
                <label>
                  Price ($)
                  <input type="number" min="1" name="price" required />
                </label>
                <label>
                  Deposit ($)
                  <input type="number" min="1" name="deposit" required />
                </label>
              </div>
              <label>
                Approximate size
                <input name="size" placeholder="5–7 inches" required />
              </label>
              <label>
                Edition
                <select value={edition} onChange={(e) => choose(e.target.value)}>
                  <option value="exclusive">Exclusive · one claim only</option>
                  <option value="limited">Limited edition</option>
                  <option value="repeat">Repeatable</option>
                </select>
              </label>
              {edition === 'limited' && (
                <label>
                  Claims available
                  <input type="number" name="limit" min="2" max="1000" required />
                </label>
              )}
            </>
          ) : (
            me.role !== 'artist' && (
              <label>
                Credit an artist
                <select name="credit" defaultValue={project?.artist}>
                  <option value="">Choose artist</option>
                  {s.users
                    .filter((u) => u.role === 'artist')
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} · @{u.handle}
                      </option>
                    ))}
                </select>
              </label>
            )
          )}
          <label>
            Visibility
            <select name="privacy">
              <option value="public">Public</option>
              <option value="followers">Followers only</option>
              <option value="private">Only me</option>
            </select>
          </label>
          {stages.length > 0 && (
            <div className="stack">
              <h3>Include progress photos</h3>
              <small>Only selected photos will be shared with this audience.</small>
              {stages.map((m) => (
                <label className="check" key={m.id}>
                  <input type="checkbox" name="stage" value={m.image} />
                  <img width="54" height="54" alt="" src={m.image} />
                  {new Date(m.created).toLocaleDateString()}
                </label>
              ))}
            </div>
          )}
          <label className="check">
            <input type="checkbox" name="consent" required /> I have the rights and consent to publish this image.
          </label>
          <button className="btn primary" disabled={saving || !image}>
            Publish {kind === 'flash' ? 'flash' : 'post'}
          </button>
        </div>
      </form>
    </div>
  )
}
function SettingsPage() {
  const { me, act, go, open, s } = useApp()
  const [avatar, setAvatar] = useState(me.avatar),
    [cover, setCover] = useState(me.cover)
  async function submit(e) {
    e.preventDefault()
    const a = Object.fromEntries(new FormData(e.currentTarget))
    if (await act('editProfile', { ...a, avatar, cover, open: !!a.open, rate: Number(a.rate) }))
      go('profile/' + me.id)
  }
  return (
    <div className="narrow stack">
      <div className="between">
        <h1>Settings</h1>
        <button className="btn ghost small" onClick={() => open('account')}>
          {s.demo ? 'Switch demo or sign in' : 'Account & sign out'}
        </button>
      </div>
      <form className="stack" onSubmit={submit}>
        <div className="pair">
          <Upload label="Profile photo" value={avatar} onChange={setAvatar} />
          <Upload label="Cover photo" value={cover} onChange={setCover} />
        </div>
        <div className="pair">
          <label>
            Display name
            <input name="name" defaultValue={me.name} required />
          </label>
          <label>
            Handle
            <input name="handle" defaultValue={me.handle} required />
          </label>
        </div>
        <label>
          Bio
          <textarea rows={3} name="bio" defaultValue={me.bio} maxLength={500} />
        </label>
        <label>
          Location
          <input name="location" defaultValue={me.location} />
        </label>
        <label>
          {me.role === 'collector' ? 'Favorite styles' : 'Specialties'}
          <input name="styles" defaultValue={me.styles.join(', ')} placeholder="Traditional, Fine line" />
        </label>
        {me.role === 'artist' && (
          <>
            <label>
              Hourly rate ($)
              <input type="number" min="1" name="rate" defaultValue={me.rate} required />
            </label>
            <label>
              Guest spots & travel dates
              <input name="travel" defaultValue={me.travel} />
            </label>
            <label>
              Booking policies
              <textarea name="policies" defaultValue={me.policies} />
            </label>
            <label className="check">
              <input type="checkbox" name="open" defaultChecked={me.open} />
              Books open · accept consultations
            </label>
          </>
        )}
        <button className="btn primary">Save changes</button>
      </form>
      <section className="panel stack">
        <h3>Install Backpiece</h3>
        <p className="muted">
          In Safari, choose Share → Add to Home Screen. In Chrome, open the browser menu and choose Install app or
          Add to Home screen.
        </p>
      </section>
    </div>
  )
}
function Profile() {
  const { id, s, me, go, open } = useApp()
  const user = s.users.find((u) => u.id === id)
  const [tab, choose] = useState('Portfolio'),
    [list, set] = useState('')
  if (!user)
    return (
      <Empty title="Profile unavailable">
        <button className="btn" onClick={() => open('account')}>
          Your account
        </button>
      </Empty>
    )
  const mine = user.id === me.id,
    artist = user.role === 'artist'
  const portfolio = s.posts.filter((p) => p.author === id)
  const studio = s.studios.find((st) => st.members.some((m) => m.artist === id))
  const following = s.users.filter((u) => u.followers.includes(user.id))
  const cover =
    user.cover || portfolio.find((p) => p.kind !== 'flash')?.image || s.studios.find((st) => st.id === id)?.image
  const tabs = ['Portfolio', ...(artist ? ['Flash'] : []), 'Healed', 'In progress', 'Boards', 'About']
  const kind = { 'In progress': 'progress', Healed: 'healed', Flash: 'flash' }[tab]
  const work = portfolio.filter((p) => (kind ? p.kind === kind : p.kind !== 'flash'))
  return (
    <div className="profile stack">
      {cover && (
        <div className="cover">
          <img src={cover} alt="" />
        </div>
      )}
      <div className="between profile-top">
        <Avatar user={user} size={88} />
        <div className="row wrap">
          <Share path={'profile/' + id} title={user.name} />
          {mine ? (
            <>
              <button className="btn ghost small" onClick={() => go('settings')}>
                Edit profile
              </button>
              <button className="btn small" onClick={() => open('account')}>
                {s.demo ? 'Switch demo' : 'Account'}
              </button>
            </>
          ) : (
            <>
              <Follow user={user} />
              <button className="btn small" onClick={() => go('messages/' + id)}>
                Message
              </button>
            </>
          )}
        </div>
      </div>
      <div className="profile-info">
        <h2>
          <Name user={user} />
        </h2>
        <p className="muted">
          @{user.handle} · {user.role}
        </p>
        <div className="row wrap">
          <button onClick={() => set('Followers')}>
            <b>{user.followers.length}</b> followers
          </button>
          <button onClick={() => set('Following')}>
            <b>{following.length}</b> following
          </button>
        </div>
        <p>{user.bio}</p>
        <div className="row wrap muted">
          {user.location && (
            <span className="row">
              <MapPin size={15} />
              {user.location}
            </span>
          )}
          {studio && (
            <button className="text-link" onClick={() => go('studio/' + studio.id)}>
              {studio.name}
            </button>
          )}
          {artist && <strong>{user.open ? 'Books open' : 'Books closed'}</strong>}
        </div>
        <div className="row wrap">
          {user.styles.map((style, k) => (
            <button className="tag" key={k} onClick={() => go('discover/' + encodeURIComponent(style))}>
              {style}
            </button>
          ))}
        </div>
        {artist && !mine && me.role === 'collector' && user.open && (
          <button className="btn primary" onClick={() => go('consult/' + id)}>
            Request consultation <ArrowUpRight size={17} />
          </button>
        )}
        {user.role === 'studio' && (
          <button className="btn primary" onClick={() => go('studio/' + id)}>
            View studio <ArrowUpRight size={17} />
          </button>
        )}
        {mine && s.demo && (
          <button className="text-link" onClick={() => open('account')}>
            Sign in or create your account
          </button>
        )}
      </div>
      <Tabs options={tabs} value={tab} onChange={choose} />
      {tab === 'Boards' ? (
        <Boards owner={id} />
      ) : tab === 'About' ? (
        <div className="stack narrow">
          {artist && (
            <>
              <h3>Booking policies</h3>
              <p>{user.policies || 'Contact the artist for details.'}</p>
              <strong>${user.rate} / hour</strong>
              <h3>Travel & guest spots</h3>
              <p>{user.travel || 'No upcoming dates announced.'}</p>
            </>
          )}
          <h3>Community</h3>
          <p>
            {portfolio.length} pieces shared · {portfolio.reduce((sum, p) => sum + p.likes.length, 0)}{' '}
            appreciations
          </p>
        </div>
      ) : (
        <Grid posts={work} />
      )}
      {list && (
        <Modal title={list} onClose={() => set('')}>
          <div className="stack">
            {(list === 'Following' ? following : s.users.filter((u) => user.followers.includes(u.id))).map((u) => (
              <div key={u.id} className="between">
                <Byline user={u} />
                <Follow user={u} />
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}
function Boards({ owner }) {
  const { me, s, go, id, page } = useApp()
  const [edit, set] = useState(false)
  const board = page === 'board' ? s.boards.find((b) => b.id === id) : null
  if (page === 'board' && !board) return <Empty title="This board is private or unavailable." />
  const mine = (board?.owner || owner || me.id) === me.id
  const boards = s.boards.filter((b) => b.owner === (owner || me.id))
  return (
    <div className="stack">
      <div className="between">
        <h1>{board?.name || 'Saved boards'}</h1>
        {mine && (
          <button className="btn small" onClick={() => set(true)}>
            {board ? <SquarePen size={16} /> : <Plus size={18} />}
            {board ? 'Edit' : 'New board'}
          </button>
        )}
      </div>
      {board ? (
        <>
          <p className="muted">
            {board.privacy === 'private' ? 'Private' : 'Public'} · {board.posts.length} pieces
          </p>
          <Grid posts={s.posts.filter((p) => board.posts.includes(p.id))} />
        </>
      ) : (
        <div className="people-grid">
          {boards.map((b) => (
            <button className="board" key={b.id} onClick={() => go('board/' + b.id)}>
              <div className="collection">
                {s.posts
                  .filter((p) => b.posts.includes(p.id))
                  .slice(0, 3)
                  .map((p) => (
                    <img key={p.id} src={p.image} alt={p.title} />
                  ))}
              </div>
              <div className="between">
                <h3>{b.name}</h3>
                {b.privacy === 'private' ? <Lock size={17} /> : <Globe2 size={17} />}
              </div>
              <p className="muted">{b.posts.length} pieces</p>
            </button>
          ))}
          {!boards.length && <p className="muted">No boards yet.</p>}
        </div>
      )}
      {edit && (
        <Modal title={board ? 'Edit board' : 'New board'} onClose={() => set(false)}>
          <BoardForm board={board} done={() => set(false)} />
        </Modal>
      )}
    </div>
  )
}
function Messages() {
  const { s, me, id, go, act } = useApp()
  const [draft, set] = useState(''),
    [image, attach] = useState(''),
    [picker, pick] = useState(false),
    [q, search] = useState('')
  const user = s.users.find((u) => u.id === id && u.id !== me.id)
  const messages = user ? s.messages.filter((m) => m.from === id || m.to === id) : []
  const inbox = useRef(null)
  const unread = s.notifications.some((n) => n.route === 'messages/' + id && !n.read)
  useEffect(() => {
    if (inbox.current) inbox.current.scrollTop = inbox.current.scrollHeight
    if (user && unread) act('notifyRead', { route: 'messages/' + id })
  }, [id, messages.length, unread])
  if (user)
    return (
      <div className="thread narrow stack">
        <div className="row">
          <button className="icon-btn" onClick={() => go('messages')} aria-label="All messages">
            <ArrowLeft />
          </button>
          <Byline user={user} />
        </div>
        <div className="messages stack" ref={inbox}>
          {!messages.length && (
            <Empty title={'Message ' + user.name}>
              <p>Share your ideas, ask about pricing, or plan your next session.</p>
            </Empty>
          )}
          {messages.map((m) => (
            <div key={m.id} className={'bubble ' + (m.from === me.id ? 'out' : '')}>
              {m.image && <img src={m.image} alt="Attachment" />}
              <p>{m.text}</p>
              <small>
                {m.project && (
                  <button className="text-link" onClick={() => go('project/' + m.project)}>
                    Project ·{' '}
                  </button>
                )}
                {relative(m.created)}
              </small>
            </div>
          ))}
        </div>
        {picker && <Upload value={image} onChange={attach} label="Attach photo" />}
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act('send', { user: id, text: draft, image })) {
              set('')
              attach('')
              pick(false)
            }
          }}
        >
          <button
            className="icon-btn"
            type="button"
            aria-label="Attach photo"
            onClick={() => {
              pick(!picker)
              attach('')
            }}
          >
            <ImagePlus size={21} />
          </button>
          <input
            value={draft}
            onChange={(e) => set(e.target.value)}
            placeholder="Write a message…"
            required={!image}
            maxLength={3000}
          />
          <button className="icon-btn" aria-label="Send message">
            <Send size={19} />
          </button>
        </form>
      </div>
    )
  const conversations = [...new Set([...s.messages].reverse().map((m) => (m.from === me.id ? m.to : m.from)))]
  return (
    <div className="narrow stack">
      <h1>Messages</h1>
      <input
        placeholder="Search people or start a conversation"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      {(q
        ? s.users
            .filter((u) => u.id !== me.id && `${u.name} ${u.handle}`.toLowerCase().includes(q.toLowerCase()))
            .map((u) => u.id)
        : conversations
      ).map((key) => {
        const u = s.users.find((u) => u.id === key)
        const last = s.messages.findLast((m) => m.from === key || m.to === key)
        return (
          <button key={key} className="between chatlink" onClick={() => go('messages/' + key)}>
            <Avatar user={u} size={46} />
            <span>
              <Name user={u} />
              <small>{last?.text || '@' + u.handle}</small>
            </span>
            <ChevronRight size={17} />
          </button>
        )
      })}
      {!q && !conversations.length && (
        <Empty title="Your inbox is empty">
          <button className="btn" onClick={() => go('discover')}>
            Find artists
          </button>
        </Empty>
      )}
    </div>
  )
}
function Community() {
  const { s, go, me } = useApp()
  const publicWork = s.posts.filter((p) => p.privacy === 'public' && p.kind !== 'flash')
  const featured = [...publicWork].sort((a, b) => b.likes.length - a.likes.length).slice(0, 3)
  const completed = s.projects.filter((p) => p.status === 'completed').length
  return (
    <div className="stack">
      <h1>Community</h1>
      <section className="community-spot">
        <img src="/art/lacewing.webp" alt="Illustrative blackwork" />
        <div className="stack">
          <span className="eyebrow">Community study / 01</span>
          <h2>Life in black</h2>
          <p>
            From the lightest stipple to solid black. Explore the community’s blackwork or share your own with the
            style “Blackwork”.
          </p>
          <div className="row wrap">
            <button className="btn primary" onClick={() => go('discover/Blackwork')}>
              Explore blackwork
            </button>
            <button className="btn ghost" onClick={() => go('create')}>
              Share work
            </button>
          </div>
        </div>
      </section>
      <h2>Community favorites</h2>
      <Grid posts={featured} />
      <section className="panel stack">
        <h2>Your milestones</h2>
        <p>
          {completed} completed projects · {s.boards.filter((b) => b.owner === me.id).length} boards ·{' '}
          {publicWork.filter((p) => p.author === me.id).length} pieces shared
        </p>
      </section>
      <h2>In progress</h2>
      <Grid posts={publicWork.filter((p) => p.sequence?.length || p.kind === 'progress')} />
    </div>
  )
}
export default function Social() {
  const { page } = useApp()
  return page === 'profile' ? (
    <Profile />
  ) : page === 'settings' ? (
    <SettingsPage />
  ) : page === 'create' ? (
    <Publish />
  ) : page === 'messages' ? (
    <Messages />
  ) : page === 'community' ? (
    <Community />
  ) : (
    <Boards />
  )
}
