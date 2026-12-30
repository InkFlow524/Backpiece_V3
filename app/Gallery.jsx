'use client'
import { useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  Heart,
  MessageCircle,
  Send,
  Plus,
  Lock,
  Globe2,
  Grid2X2,
  PanelsTopLeft,
  SlidersHorizontal,
  Search,
  X,
  MapPin,
  Check,
  ChevronDown,
  Layers,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Maximize2,
} from 'lucide-react'
import { useApp, Modal, Byline, Follow, Avatar, Tabs, Empty, relative, BpImg } from './ui'
import { SafetyActions } from './Privacy'
import ArtworkViewer from './ArtworkViewer'
import { isBundledClient, publicWebOrigin } from '../lib/client-api.mjs'
import { publicShareUrl } from '../lib/share-url.mjs'
import { isCatalogSharePost, publicShareRoute } from '../lib/share-public.mjs'
import { shareLink } from './platform.mjs'

export function BoardForm({ post, board, done }) {
  const { act } = useApp()
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault()
        const fields = Object.fromEntries(new FormData(e.currentTarget))
        if (
          await act(board ? 'boardEdit' : 'board', {
            ...fields,
            id: post?.id,
            board: board?.id,
          })
        )
          done()
      }}
    >
      <label>
        Board name
        <input
          autoFocus
          name="name"
          maxLength={60}
          defaultValue={board?.name}
          required
          placeholder="Ideas for my sleeve"
        />
      </label>
      <label>
        Visibility
        <select name="privacy" defaultValue={board?.privacy || 'private'}>
          <option value="private">Private · only you</option>
          <option value="public">Public · on your profile</option>
        </select>
      </label>
      <button className="btn primary">{board ? 'Update board' : 'Create board'}</button>
    </form>
  )
}
function Save({ post }) {
  const { s, me, act } = useApp()
  const [mode, set] = useState('')
  const boards = s.boards.filter((b) => b.owner === me.id)
  const saved = boards.some((b) => b.posts.includes(post.id))
  const close = () => set('')
  return (
    <>
      <button
        className="save"
        aria-label="Save to board"
        aria-pressed={saved}
        onClick={() => set(boards.length ? 'list' : 'create')}
      >
        <Bookmark fill={saved ? 'currentColor' : 'none'} />
      </button>
      {mode && (
        <Modal title={mode === 'create' ? 'New board' : 'Save to board'} onClose={close}>
          {mode === 'create' ? (
            <BoardForm post={post} done={close} />
          ) : (
            <div className="stack">
              {boards.map((b) => (
                <button
                  className="between account-option"
                  key={b.id}
                  onClick={async () => {
                    if (await act('save', { id: post.id, board: b.id })) close()
                  }}
                >
                  <span className="row">
                    {b.privacy === 'private' ? <Lock size={18} /> : <Globe2 size={18} />}
                    {b.name}
                  </span>
                  {b.posts.includes(post.id) ? <Check size={20} /> : <Plus size={20} />}
                </button>
              ))}
              <button className="btn" onClick={() => set('create')}>
                <Plus size={17} />
                New board
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
export function Share({ path, title }) {
  const { s, toast } = useApp()
  const [fallback, set] = useState('')
  async function share() {
    const route = publicShareRoute(s, path)
    if (!route) {
      const post = s.posts.find((p) => p.id === path.split('/')[1])
      if (post?.privacy && post.privacy !== 'public') return toast('Only public posts can be shared by link.')
      if (s.demo && post && !isCatalogSharePost(post))
        return toast('New demo work stays in this browser. Create an account to share publicly.')
      return toast('This link is not available to share.')
    }
    const origin = isBundledClient() ? publicWebOrigin() : window.location.origin
    const url = publicShareUrl(origin, route)
    try {
      if (await shareLink(title, url) === 'copied') toast('Link copied')
    } catch (e) {
      if (e.name !== 'AbortError') set(url)
    }
  }
  return (
    <>
      <button aria-label="Share link" className="share" onClick={share}>
        <Send />
      </button>
      {fallback && (
        <Modal title="Share link" onClose={() => set('')}>
          <input readOnly value={fallback} onFocus={(e) => e.target.select()} />
        </Modal>
      )}
    </>
  )
}
function Actions({ post: p, onComment }) {
  const { me, go, act } = useApp()
  const liked = p.likes.includes(me.id)
  return (
    <div className="actions row">
      <button
        className="like"
        aria-label={liked ? 'Unlike' : 'Like'}
        aria-pressed={liked}
        onClick={() => act('like', { id: p.id })}
      >
        <Heart fill={liked ? 'currentColor' : 'none'} />
        {p.likes.length || ''}
      </button>
      <button aria-label="Comments" onClick={onComment || (() => go('post/' + p.id))}>
        <MessageCircle />
        {p.comments.length || ''}
      </button>
      <Share title={p.title} path={'post/' + p.id} />
      <Save post={p} />
    </div>
  )
}
const sold = (p) => p.claimedBy || (p.limit && p.claimCount >= p.limit)
const edition = (p) =>
  sold(p)
    ? 'Claimed'
    : p.exclusive
      ? 'Exclusive'
      : p.limit
        ? `${p.limit - (p.claimCount || 0)} left`
        : 'Repeatable'
function Tile({ p, index, feed }) {
  const { s, go } = useApp()
  const user = s.users.find((u) => u.id === p.author)
  const flash = p.kind === 'flash'
  const open = () => go('post/' + p.id)
  return (
    <article className={'tile ' + (flash ? 'flash-tile' : '')}>
      {feed && (
        <div className="feed-author between">
          <Byline user={user} />
          <Follow user={user} />
        </div>
      )}
      <button className="artwork" onClick={open} aria-label={p.title}>
        <BpImg src={p.image} loading={index < 5 ? 'eager' : 'lazy'} alt={p.alt || p.title} />
        {flash ? (
          <span className="edition">{edition(p)}</span>
        ) : p.sequence?.length ? (
          <span className="sequence">
            <Layers size={17} />
          </span>
        ) : null}
      </button>
      {flash && (
        <button className="between flash-title" onClick={open}>
          <strong>{p.title}</strong>
          <span>${p.price}</span>
        </button>
      )}
      <div className="tile-info between">
        <Byline user={user} size={32} sub={flash ? p.style : user.location} />
        <Actions post={p} />
      </div>
      {feed && (
        <button className="feed-caption" onClick={open}>
          <strong>{p.title}</strong> {p.caption} <small>{relative(p.created)}</small>
        </button>
      )}
    </article>
  )
}
export function Grid({ posts, feed = false, compact = false }) {
  if (!posts.length)
    return (
      <Empty title="No work here yet">
        <p>Try a different filter or check back for new work.</p>
      </Empty>
    )
  return (
    <div className={'gallery ' + (feed ? 'stream ' : '') + (compact ? 'compact' : '')}>
      {posts.map((p, index) => (
        <Tile key={p.id} p={p} index={index} feed={feed} />
      ))}
    </div>
  )
}

function Detail() {
  const { s, id, me, go, act, open } = useApp()
  const p = s.posts.find((p) => p.id === id)
  const [photo, set] = useState(0)
  const [expanded, expand] = useState(false)
  const [copy, write] = useState('')
  if (!p)
    return (
      <Empty title="This work isn’t available">
        <p>It may be private or shared in a different network.</p>
        {s.demo && (
          <button className="btn primary" onClick={() => open('account')}>
            Sign in
          </button>
        )}
      </Empty>
    )
  const user = s.users.find((u) => u.id === p.author)
  const mine = p.author === me.id
  const flash = p.kind === 'flash'
  const images = [p.image, ...(p.sequence || [])]
  const project = s.projects.find((item) => item.post === p.id)
  const credit = s.users.find((u) => u.id === p.credit)
  return (
    <div className="stack">
      <div className="between">
        <button
          className="row muted"
          onClick={() => (history.length > 1 ? history.back() : go(flash ? 'flash' : 'feed'))}
        >
          <ArrowLeft size={18} /> Back
        </button>
        <span className="eyebrow">{p.kind === 'work' ? 'Portfolio' : p.kind}</span>
      </div>
      <div className="detail">
        <div className="detail-photo">
          <button className="expand-art" onClick={() => expand(true)} aria-label="View full-screen artwork">
            <BpImg src={images[photo]} alt={p.alt || p.title} />
            <span><Maximize2 size={19} /></span>
          </button>
          {images.length > 1 && (
            <>
              <div className="between">
                <button
                  className="icon-btn"
                  aria-label="Previous photo"
                  onClick={() => set((photo + images.length - 1) % images.length)}
                >
                  <ChevronLeft />
                </button>
                <button
                  className="icon-btn"
                  aria-label="Next photo"
                  onClick={() => set((photo + 1) % images.length)}
                >
                  <ChevronRight />
                </button>
              </div>
              <span className="edition">
                {photo === 0 ? 'Cover' : `Progress ${photo} / ${images.length - 1}`}
              </span>
            </>
          )}
        </div>
        {expanded && (
          <ArtworkViewer
            title={p.title}
            alt={p.alt}
            images={images}
            photo={photo}
            onPhoto={set}
            onClose={() => expand(false)}
          />
        )}
        <section className="detail-body stack">
          <div className="between">
            <Byline user={user} />
            <Follow user={user} />
          </div>
          <div>
            <div className="between">
              <h1>{p.title}</h1>
              {flash && <h2>${p.price}</h2>}
            </div>
            <p className="muted">{[p.style, p.placement, p.size].filter(Boolean).join(' · ')}</p>
          </div>
          <div>
            <p>{p.caption}</p>
            {p.synthetic && <small>Synthetic demonstration artwork · fictional profile</small>}
          </div>
          {credit && (
            <button className="text-link" onClick={() => go('profile/' + credit.id)}>
              Tattoo by @{credit.handle}
            </button>
          )}
          {flash && (
            <p className="muted">
              {edition(p)} · ${p.deposit} deposit
            </p>
          )}
          {!mine && user.role === 'artist' && (
            <div className="row wrap">
              {project ? (
                <button className="btn primary" onClick={() => go('project/' + project.id)}>
                  View project
                </button>
              ) : flash && me.role === 'collector' ? (
                <button className="btn primary" disabled={!!sold(p)} onClick={() => go('claim/' + p.id)}>
                  {sold(p) ? 'Already claimed' : 'Claim flash'}
                  <ArrowUpRight size={17} />
                </button>
              ) : me.role === 'collector' && user.open ? (
                <button className="btn primary" onClick={() => go('consult/' + user.id)}>
                  Request consultation
                </button>
              ) : null}
              <button className="btn ghost" onClick={() => go('messages/' + user.id)}>
                Message
              </button>
            </div>
          )}
          {mine && (
            <label>
              Visibility
              <select value={p.privacy} onChange={(e) => act('visibility', { id, privacy: e.target.value })}>
                <option value="public">Public</option>
                <option value="followers">Followers</option>
                <option value="private">Private</option>
              </select>
            </label>
          )}
          <Actions post={p} onComment={() => document.getElementById('comment').focus()} />
          {!mine && <SafetyActions user={user} post={p} />}
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await act('comment', { id, text: copy })) write('')
            }}
          >
            <input
              id="comment"
              value={copy}
              onChange={(e) => write(e.target.value)}
              placeholder="Add a comment…"
              required
              maxLength={700}
            />
            <button aria-label="Post comment" className="icon-btn">
              <Send size={19} />
            </button>
          </form>
          {[...p.comments].reverse().map((c) => {
            const author = s.users.find((u) => u.id === c.author)
            return (
              <div key={c.id} className="row comment between">
                <div className="row">
                  <Avatar user={author} size={30} />
                  <p>
                    <button onClick={() => go('profile/' + author.id)}>
                      <strong>{author.name}</strong>
                    </button>{' '}
                    {c.text} <small>{relative(c.created)}</small>
                  </p>
                </div>
                {c.author !== me.id && author && !author.unavailable && (
                  <SafetyActions user={author} comment={c} />
                )}
              </div>
            )
          })}
        </section>
      </div>
    </div>
  )
}
const match = (q, ...parts) =>
  q
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => parts.join(' ').toLowerCase().includes(word))
function Browse() {
  const { s, me, page, id, go } = useApp()
  const flash = page === 'flash',
    feed = page === 'feed'
  const tabs = feed
    ? ['For you', 'Following', 'Nearby']
    : flash
      ? ['Available', 'Exclusive', 'Limited', 'Repeatable', 'All']
      : ['Trending', 'Newest', 'Artists', 'Studios', 'Collectors', 'Flash']
  const [tab, choose] = useState(tabs[0]),
    [q, search] = useState(id),
    [grid, toggle] = useState(false)
  const [filter, show] = useState(false),
    [filters, set] = useState({})
  const people = ['Artists', 'Studios', 'Collectors'].includes(tab)
  const city = filters.city || (tab === 'Nearby' ? me.location.split(',')[0] : '')
  const valid = (u) => u && !u.unavailable && match(city, u.location) && (!filters.open || u.open)
  const users = s.users.filter(
    (u) =>
      valid(u) &&
      match(filters.style || '', ...u.styles) &&
      match(q, u.name, u.handle, u.location, u.bio, ...u.styles) &&
      tab.toLowerCase() === u.role + 's',
  )
  const posts = s.posts.filter((p) => {
    const artist = s.users.find((u) => u.id === p.author)
    if (
      !valid(artist) ||
      !match(filters.style || '', p.style) ||
      !match(filters.placement || '', p.placement)
    )
      return false
    if ((flash || tab === 'Flash') !== (p.kind === 'flash')) return false
    if (tab === 'Following' && !artist.followers.includes(me.id)) return false
    if (
      flash &&
      tab !== 'All' &&
      (sold(p) ||
        (tab === 'Exclusive' && !p.exclusive) ||
        (tab === 'Limited' && !(p.limit > 1)) ||
        (tab === 'Repeatable' && p.limit))
    )
      return false
    return match(
      q,
      p.title,
      p.style,
      p.subject,
      p.placement,
      p.caption,
      artist.name,
      artist.handle,
      artist.location,
    )
  })
  if (tab === 'For you') {
    const picks = ['work1', 'work4', 'work3', 'work8', 'work7', 'work5', 'work2', 'work6', 'work10']
    const preferred = new Set(me.styles.map((style) => style.toLowerCase()))
    const follows = new Set(s.users.filter((u) => u.followers.includes(me.id)).map((u) => u.id))
    const rank = (p) => {
      const boost = Number(preferred.has(p.style.toLowerCase())) + Number(follows.has(p.author))
      if (!p.synthetic) return -10 - boost
      const pick = picks.indexOf(p.id)
      return pick < 0 ? 100 - boost : pick < 3 ? pick : pick - boost * 0.4
    }
    posts.sort((a, b) => rank(a) - rank(b))
  }
  if (tab === 'Trending')
    posts.sort((a, b) => b.likes.length + b.comments.length - a.likes.length - a.comments.length)
  if (tab === 'Newest') posts.sort((a, b) => b.created.localeCompare(a.created))
  const active = Object.values(filters).filter(Boolean).length
  return (
    <>
      {!feed && (
        <div className="browse-head between">
          <h1>{flash ? 'Flash' : 'Discover'}</h1>
          <div className="searchbox">
            <Search size={19} />
            <input
              aria-label="Search"
              placeholder={
                flash ? 'Search designs, styles, placement…' : 'Search artists, styles, placement…'
              }
              value={q}
              onChange={(e) => search(e.target.value)}
            />
            {q && (
              <button aria-label="Clear" onClick={() => search('')}>
                <X size={18} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className={'gallery-tools between ' + (feed ? 'home-tabs' : '')}>
        <Tabs value={tab} onChange={choose} options={tabs} />
        <div className="row">
          <button
            className={'filter-button row ' + (active ? 'on' : '')}
            onClick={() => show(true)}
            aria-label="Filters"
          >
            <SlidersHorizontal size={18} />
            <span>Filters</span>
            {active || null}
          </button>
          {feed && (
            <button
              aria-label="Switch layout"
              className="icon-btn layout-toggle"
              onClick={() => toggle(!grid)}
            >
              {grid ? <PanelsTopLeft size={20} /> : <Grid2X2 size={20} />}
            </button>
          )}
        </div>
      </div>
      {tab === 'Nearby' && (
        <button className="row location" onClick={() => (me.location ? go('settings') : show(true))}>
          <MapPin size={16} />
          {city || 'Choose a city'}
          <ChevronDown size={16} />
        </button>
      )}
      {people ? (
        <div className="people-grid">
          {users.map((u) => (
            <article key={u.id} className="person">
              <button className="person-cover" onClick={() => go('profile/' + u.id)}>
                {(u.cover || s.posts.find((p) => p.author === u.id)?.image || u.avatar) && (
                  <BpImg src={u.cover || s.posts.find((p) => p.author === u.id)?.image || u.avatar} alt="" />
                )}
              </button>
              <div className="between">
                <Byline user={u} />
                <Follow user={u} />
              </div>
              <p className="muted">{u.styles.slice(0, 3).join(' · ')}</p>
              {u.role === 'artist' && (
                <span className="eyebrow">{u.open ? 'Books open' : 'Books closed'}</span>
              )}
            </article>
          ))}
          {!users.length && <Empty title="No matches" />}
        </div>
      ) : feed && !s.demo && !s.posts.length ? (
        <Empty title="Welcome to Backpiece">
          <p>This is your invited network. Your demo artwork and conversations stay separate.</p>
          <div className="row wrap">
            <button
              className="btn primary"
              onClick={() => go(me.role === 'collector' ? 'discover' : 'create')}
            >
              {me.role === 'collector' ? 'Find artists' : 'Share your first piece'}
            </button>
            <button className="btn ghost" onClick={() => go('settings')}>
              Edit profile
            </button>
          </div>
        </Empty>
      ) : (
        <Grid posts={posts} feed={feed} compact={grid} />
      )}
      {filter && (
        <Modal title="Filters" onClose={() => show(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              set(Object.fromEntries(new FormData(e.currentTarget)))
              show(false)
            }}
          >
            <label>
              Style
              <select name="style" defaultValue={filters.style}>
                <option value="">All styles</option>
                {[...new Set(s.posts.map((p) => p.style))].sort().map((style) => (
                  <option key={style}>{style}</option>
                ))}
              </select>
            </label>
            <label>
              City
              <input name="city" defaultValue={filters.city} placeholder="Enter city" />
            </label>
            {!people && (
              <label>
                Body placement
                <input
                  name="placement"
                  placeholder="Forearm, back, chest…"
                  defaultValue={filters.placement}
                />
              </label>
            )}
            <label className="check">
              <input type="checkbox" name="open" defaultChecked={!!filters.open} /> Books open only
            </label>
            <button className="btn primary">Apply filters</button>
            <button
              type="button"
              className="text-link"
              onClick={() => {
                set({})
                show(false)
              }}
            >
              Clear filters
            </button>
          </form>
        </Modal>
      )}
    </>
  )
}
export default function Gallery() {
  return useApp().page === 'post' ? <Detail /> : <Browse />
}
