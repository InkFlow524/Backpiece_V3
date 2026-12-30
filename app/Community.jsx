'use client'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Flower2, Sparkles } from 'lucide-react'
import { Avatar, Empty, Modal, Tabs, useApp, BpImg } from './ui'
import { Grid } from './Gallery'
import { Journey } from './community/Journey'
import { Stories, StoryDetail } from './community/Stories'
import { stageName, useCommunityAction } from './community/actions'
import './community.css'

export { CommunityProfile } from './community/Journey'
export { ProjectShowcase } from './community/Stories'

function BrowseLink({ to, children }) {
  const { go } = useApp()
  return <button className="text-link" onClick={() => go('community/' + to)}>{children} <ArrowRight size={16} /></button>
}

function Entry({ study, work, close }) {
  const { me, go } = useApp()
  const { busy, save, error } = useCommunityAction()
  const options = work.filter((p) => p.kind === study.kind && p.author === me.id)
  return (
    <Modal title="Enter this challenge" onClose={close}>
      <form className="stack cm-release" onSubmit={async (e) => {
        e.preventDefault()
        const fields = new FormData(e.currentTarget)
        if (await save('enter', { round: study.id, post: fields.get('post'), consent: fields.has('consent') })) close()
      }}>
        <p>{study.brief}</p>
        {options.length ? (
          <>
            <div className="cm-options">
              {options.map((post) => <label key={post.id}>
                <BpImg src={post.image} alt={post.alt || post.title} />
                <span className="row"><input type="radio" required name="post" value={post.id} /> {post.title}</span>
              </label>)}
            </div>
            <label className="check">
              <input type="checkbox" required name="consent" />
              I have permission to feature this public post in the challenge and its archive. I can withdraw it anytime.
            </label>
            {error}
            <button className="btn primary" disabled={busy}>Submit entry</button>
          </>
        ) : (
          <>
            <p className="muted">You need a public {stageName[study.kind].toLowerCase()} post of your own. Publish one, then return to enter it.</p>
            <button type="button" className="btn primary" onClick={() => go('create')}>Create post</button>
          </>
        )}
      </form>
    </Modal>
  )
}

function Challenges({ work }) {
  const { s } = useApp()
  const { busy, save, error } = useCommunityAction()
  const [open, show] = useState(false)
  const [selected, choose] = useState('')
  const rounds = s.community.challenges
  const study = rounds.find((v) => v.id === selected) ?? rounds[0]
  const active = study === rounds[0]
  const entries = work.filter((p) => study.entries.includes(p.id))
  return (
    <section className="stack">
      <div className="between wrap cm-round">
        <h2>Monthly challenge</h2>
        {rounds.length > 1 && <select value={study.id} aria-label="Challenge archive" onChange={(e) => choose(e.target.value)}>
          {rounds.map((v) => <option value={v.id} key={v.id}>{v.id} · {v.name}</option>)}
        </select>}
      </div>
      <div className="cm-call stack">
        <span className="eyebrow">{stageName[study.kind]} / {active ? 'Open call' : 'Archive'}</span>
        <h2>{study.name}</h2>
        <p>{study.brief}</p>
        {active && <small>One entry per member · closes {new Date(study.closes).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} local time</small>}
        {study.mine ? (
          <>
            <p>{study.mine.post ? 'Your entry is in this collection.' : 'Your entry is hidden while the post is unavailable.'}</p>
            <button className="btn ghost" disabled={busy} onClick={() => save('withdraw', { id: study.mine.id })}>Withdraw entry</button>
          </>
        ) : active && <button className="btn primary" onClick={() => show(true)}>Enter challenge</button>}
        {error}
      </div>
      <h3>Entries · {entries.length}</h3>
      {entries.length ? <Grid posts={entries} /> : <p className="muted">No visible entries yet.</p>}
      {open && active && <Entry key={study.id} study={study} work={work} close={() => show(false)} />}
    </section>
  )
}

function Styles({ work }) {
  const [pick, select] = useState('')
  const styles = new Map()
  for (const p of work) {
    const key = p.style?.trim().toLowerCase()
    if (!key) continue
    if (!styles.has(key)) styles.set(key, [])
    styles.get(key).push(p)
  }
  if (!styles.size) return <Empty title="Styles appear as public work is shared" />
  return (
    <section className="stack">
      <div className="between wrap">
        <h2>Explore by style</h2>
        {pick && <button className="text-link" onClick={() => select('')}>All styles</button>}
      </div>
      <div className="cm-styles">
        {[...styles].map(([key, posts]) => (
          <button key={key} aria-pressed={pick === key} onClick={() => select(pick === key ? '' : key)}>
            <BpImg src={posts[0].image} alt="" loading="lazy" />
            <span>{posts[0].style}</span>
            <small>{posts.length}</small>
          </button>
        ))}
      </div>
      <Grid posts={styles.get(pick) ?? work} />
    </section>
  )
}

function Feature({ subject, image, studio }) {
  const { go } = useApp()
  return (
    <button className="cm-feature" onClick={() => go((studio ? 'studio/' : 'profile/') + subject.id)}>
      {image ? <BpImg src={image} alt="" loading="lazy" /> : <Avatar user={subject} size={72} />}
      <span>
        <small className="eyebrow">Featured {studio ? 'studio' : 'artist'}</small>
        <strong>{subject.name}</strong>
        <small>{subject.location || '@' + subject.handle}</small>
      </span>
      <ArrowUpRight size={18} />
    </button>
  )
}

function Highlights({ work }) {
  const { s, go } = useApp()
  const { challenges, stories, studios } = s.community
  const prompt = challenges[0]
  const users = new Map(s.users.filter((u) => !u.unavailable).map((u) => [u.id, u]))
  // Rotate by month and give each author one slot, independent of likes or output.
  const monthly = Number(prompt.id.replace('-', ''))
  const picks = [...new Map(work.slice().reverse().map((v) => [v.author, v])).values()].reverse()
  const featured = picks[monthly % picks.length]
  const artists = picks.filter((v) => users.get(v.author)?.role === 'artist' && v.author !== featured?.author)
  const artist = artists[monthly % artists.length] ?? (users.get(featured?.author)?.role === 'artist' ? featured : null)
  const spaces = s.studios.filter((st) => studios.includes(st.id) && users.has(st.id))
  const studio = spaces[monthly % spaces.length]
  const healed = work.filter((p) => p.kind === 'healed')
  return (
    <div className="cm-highlights stack">
      {featured ? (
        <button className="cm-cover" onClick={() => go('post/' + featured.id)}>
          <BpImg src={featured.image} alt={featured.alt || featured.title} />
          <span className="stack">
            <small className="eyebrow">Featured artwork / {featured.style}</small>
            <strong>{featured.title}</strong>
            <span>{users.get(featured.author)?.name}</span>
            <span className="row">View artwork <ArrowUpRight size={18} /></span>
          </span>
        </button>
      ) : (
        <div className="cm-call stack">
          <Flower2 /><h2>Community showcase</h2>
          <p>Public artwork from members appears here. Private projects stay between the artist and collector.</p>
          <button className="btn" onClick={() => go('create')}>Share artwork</button>
        </div>
      )}
      {(artist || studio) && <div className="cm-features">
        {artist && <Feature subject={users.get(artist.author)} image={users.get(artist.author).avatar || artist.image} />}
        {studio && <Feature subject={users.get(studio.id)} image={studio.image || users.get(studio.id).avatar} studio />}
      </div>}
      <button className="cm-prompt between" onClick={() => go('community/challenges')}>
        <span><small className="eyebrow">Monthly challenge</small><strong>{prompt.name}</strong>{prompt.brief}</span>
        <ArrowRight />
      </button>
      {stories.length > 0 && <section className="stack">
        <div className="between wrap"><h2>Project stories</h2><BrowseLink to="stories">All stories</BrowseLink></div>
        <Stories stories={stories.slice(0, 2)} />
      </section>}
      {healed.length > 0 && <section className="stack">
        <div className="between wrap"><h2>Healed work</h2><BrowseLink to="healed">All healed</BrowseLink></div>
        <Grid posts={healed.slice(0, 4)} compact />
      </section>}
    </div>
  )
}

function Projects({ following, work }) {
  const { s, me, go } = useApp()
  const { stories, controls } = s.community
  const requests = controls.filter((v) => v.pending && !v.pending.mine)
  const items = following ? stories.filter((v) => v.following) : stories
  const progress = work.filter((post) => post.kind === 'progress' || post.sequence?.length)
  return <section className="stack">
    <div className="between wrap">
      <h2>{following ? 'Stories I follow' : 'Project stories'}</h2>
      {!following && me.role !== 'studio' && <button className="text-link" onClick={() => go('projects')}>Share from a project <ArrowUpRight size={16} /></button>}
    </div>
    {requests.map((v) => <button key={v.project} className="btn" onClick={() => go('project/' + v.project)}>
      Review proposal · {s.projects.find((p) => p.id === v.project)?.title}
    </button>)}
    {following && !items.length ? <Empty title="Follow a project from design to healed work">
      <BrowseLink to="stories">Browse stories</BrowseLink>
    </Empty> : <Stories stories={items} />}
    {!following && progress.length > 0 && <><h2>In progress</h2><Grid posts={progress} /></>}
  </section>
}

export default function Community() {
  const { s, go, id } = useApp()
  const allowed = new Set(s.community.work)
  const work = s.posts.filter((p) => allowed.has(p.id))
  const unread = s.community.stories.filter((v) => v.unread).length
  const routes = {
    '': 'Highlights', stories: 'Stories', following: unread ? `Following (${unread})` : 'Following',
    healed: 'Healed', styles: 'Styles', challenges: 'Challenges',
  }
  const healed = s.community.stories.filter((v) => v.frames.some((f) => f.kind === 'healed'))
  return (
    <div className="stack cm-shell">
      <div className="between">
        <h1>Community</h1>
        <button className={'btn small ' + (id === 'journey' ? 'primary' : 'ghost')} aria-pressed={id === 'journey'} onClick={() => go('community/journey')}><Sparkles size={15} /> My journey</button>
      </div>
      <Tabs options={Object.values(routes)} value={id === 'journey' ? null : Object.hasOwn(routes, id) ? routes[id] : 'Stories'}
        onChange={(value) => go('community/' + Object.keys(routes).find((key) => routes[key] === value))} />
      {id === '' ? <Highlights work={work} />
        : id === 'journey' ? <Journey />
        : id === 'styles' ? <Styles work={work} />
        : id === 'healed' ? <section className="stack"><h2>Healed work</h2>
          {!!healed.length && <Stories stories={healed} />}
          <Grid posts={work.filter((v) => v.kind === 'healed')} />
        </section>
        : id === 'stories' || id === 'following' ? <Projects following={id === 'following'} work={work} />
        : id === 'challenges' ? <Challenges work={work} />
        : <StoryDetail story={s.community.stories.find((v) => v.id === id)} />}
    </div>
  )
}
