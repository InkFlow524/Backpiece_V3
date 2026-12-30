'use client'
import { useState } from 'react'
import { ArrowUpRight, Flower2, Lock, Sparkles } from 'lucide-react'
import { annualRecap, tattooJourney } from '../../lib/community/journey.mjs'
import { Empty, Modal, useApp, BpImg } from '../ui'
import { stageName, useCommunityAction } from './actions'

function Milestones({ close, selected }) {
  const { s } = useApp()
  const { save, busy, error } = useCommunityAction()
  const [badges, choose] = useState(selected.map((v) => v.id))
  return (
    <Modal title="Your milestones" onClose={close}>
      <div className="stack">
        <p className="muted">Only you see this list. Choose up to three earned titles to show on your profile. Uncheck all to keep them private.</p>
        {s.community.milestones.map((b) => (
          <label className="row cm-badge" key={b.id}>
            <input type="checkbox" checked={badges.includes(b.id)}
              disabled={!b.earned || (badges.length >= 3 && !badges.includes(b.id))}
              onChange={(e) => choose(e.target.checked ? [...badges, b.id] : badges.filter((id) => id !== b.id))} />
            <span>
              <strong>{b.name}</strong> <small>· {b.earned ? 'Earned' : 'Not yet earned'}</small>
              <small>{b.detail}</small>
            </span>
          </label>
        ))}
        {error}
        <button className="btn primary" disabled={busy} onClick={async () => {
          if (await save('display', { badges })) close()
        }}>{badges.length ? 'Save profile display' : 'Keep all private'}</button>
      </div>
    </Modal>
  )
}

export function CommunityProfile({ user }) {
  const { s, me, go, id, page } = useApp()
  const [open, edit] = useState(false)
  if (!s.community || user.unavailable) return null
  const mine = me.id === user.id
  const badges = s.community.profiles.find((v) => v.id === user.id)?.badges ?? []
  const stories = s.community.stories.filter((v) => v.artist === user.id)
  if (!mine && !badges.length && !stories.length) return null
  return (
    <div className="row wrap cm-profile">
      {badges.map((b) => <span className="row" key={b.id}><Flower2 size={16} /> {b.name}</span>)}
      {mine && <button className="btn small ghost" onClick={() => edit(true)}>
        <Sparkles size={14} /> {badges.length ? 'Edit milestones' : 'Your milestones'}
      </button>}
      {mine && (page !== 'community' || id !== 'journey') && (
        <button className="text-link" onClick={() => go('community/journey')}>My journey <ArrowUpRight size={14} /></button>
      )}
      {page === 'profile' && stories.map((v) => (
        <button className="text-link" key={v.id} onClick={() => go('community/' + v.id)}>Story: {v.title} <ArrowUpRight size={14} /></button>
      ))}
      {open && <Milestones close={() => edit(false)} selected={badges} />}
    </div>
  )
}

const labels = { ...stageName, session: 'Sitting', completed: 'Project completed' }

export function Journey() {
  const { s, me, go } = useApp()
  const events = tattooJourney(s, me)
  const years = [...new Set(events.map((v) => new Date(v.created).getFullYear()))]
  const [selection, set] = useState(null)
  const year = years.includes(selection) ? selection : years[0]
  const recap = annualRecap(events, year)
  const photos = recap.items.filter((v) => v.image).slice(0, 3)
  return (
    <section className="stack">
      <div className="between wrap">
        <h2>My journey</h2>
        <span className="row muted"><Lock size={15} /> Only you can see this recap</span>
      </div>
      <CommunityProfile user={me} />
      {!events.length ? <Empty title="Your story starts here">
        <p>Project photos, sittings and your tattoo posts will appear in your private year in review.</p>
        <button className="btn" onClick={() => go('create')}>Add a tattoo post</button>
      </Empty> : (
        <>
          <div className="cm-year">
            <div className="stack">
              <div className="between wrap">
                <span className="eyebrow">Year in review</span>
                <select aria-label="Recap year" value={year} onChange={(e) => set(Number(e.target.value))}>
                  {years.map((y) => <option key={y}>{y}</option>)}
                </select>
              </div>
              <h3>{year}</h3>
              <div className="cm-numbers">
                <span><strong>{recap.completed}</strong>Projects finished</span>
                <span><strong>{recap.sessions}</strong>Sittings</span>
                <span><strong>{recap.healed}</strong>Healed photos</span>
              </div>
              {recap.styles.length > 0 && <p>{recap.styles.join(' · ')}</p>}
            </div>
            {photos.length > 0 && <div className="cm-collage">
              {photos.map((v, i) => <BpImg key={i} src={v.image} alt={v.title} />)}
            </div>}
          </div>
          <h3>{year} in ink</h3>
          <div className="cm-timeline">
            {recap.items.map((v, i) => (
              <button key={i} onClick={() => go(v.target)}>
                <small>{new Date(v.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
                {v.image ? <BpImg src={v.image} alt={v.title} loading="lazy" /> : <Flower2 />}
                <span><strong>{v.title}</strong><small>{labels[v.kind]}{v.style ? ` · ${v.style}` : ''}</small></span>
                <ArrowUpRight size={18} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
