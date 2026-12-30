'use client'
import { useState } from 'react'
import { ArrowUpRight, Check, Images, Lock, Plus } from 'lucide-react'
import { useApp, Byline, Modal, Empty, BpImg } from '../ui'
import { SafetyActions } from '../Privacy'
import { stageName, useCommunityAction } from './actions'

function Release({ project, control, close }) {
  const { me, s } = useApp()
  const { pending, published, options } = control
  const { save, busy, error } = useCommunityAction()
  const artist = me.id === project.artist
  const [frames, select] = useState(published?.frames ?? [])
  const [consent, agree] = useState(false)
  const [revoke, confirm] = useState(false)
  const id = project.id
  async function send(type, fields) {
    if (await save(type, { id, ...fields })) close()
  }
  const review = pending && !pending.mine && !!pending.frames
  return (
    <Modal title={revoke ? 'Remove this story?' : pending ? 'Review showcase' : 'Project showcase'} onClose={close}>
      {revoke ? (
        <div className="stack">
          <p>Remove the story, pending changes and all follows. Your private project and its photos stay intact. Publishing again requires both approvals.</p>
          <button className="btn primary" disabled={busy} onClick={() => send('revoke', { story: control.story })}>
            Revoke permission & remove
          </button>
          <button className="btn" disabled={busy} onClick={() => confirm(false)}>Keep story</button>
        </div>
      ) : (
        <form className="stack cm-release" onSubmit={(e) => {
          e.preventDefault()
          if (review) send('approve', { revision: pending.revision, consent })
          else if (!pending) send('propose', {
            title: new FormData(e.currentTarget).get('title'), frames, consent, revision: published?.revision,
          })
        }}>
          <p className="muted">
            {s.demo ? 'Only this demo can see approved stories. ' : 'Approved stories are visible to Backpiece members. '}
            Only the artist, showcase title and approved images appear. Leave out names, faces and identifying details.
          </p>
          {pending ? (
            <>
              <h3>{pending.title || 'Images no longer available'}</h3>
              {pending.mine && <p>Waiting for {artist ? 'the collector' : 'the artist'} to review.</p>}
              {pending.frames?.map((f, i) => (
                <div key={f.image}>
                  <small>{i + 1} / {stageName[f.kind]}</small>
                  <BpImg src={f.image} alt={stageName[f.kind]} />
                </div>
              ))}
            </>
          ) : (
            <>
              <label>Showcase title
                <input name="title" required maxLength={80} defaultValue={published?.title} placeholder="A name for the community" />
              </label>
              <strong>Select up to 20 images in project order</strong>
              <div className="cm-options">
                {options.map((f) => (
                  <label key={f.id}>
                    <BpImg src={f.image} alt={stageName[f.kind]} />
                    <span className="row">
                      <input type="checkbox" checked={frames.includes(f.id)}
                        disabled={frames.length >= 20 && !frames.includes(f.id)}
                        onChange={(e) => select(e.target.checked ? [...frames, f.id] : frames.filter((v) => v !== f.id))} />
                      {stageName[f.kind]}
                    </span>
                  </label>
                ))}
              </div>
              <small>You can add your own shared images and keep previously approved ones. Drafts, references and notes are never included.</small>
            </>
          )}
          {published && <small>The current story stays live until you both approve this version or either of you revokes it.</small>}
          {(review || !pending) && (
            <>
              <label className="check">
                <input required type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
                {artist ? 'I hold the rights to my work' : 'I am the client'} and I consent to publishing this title and these images. Either of us can revoke permission.
              </label>
              <button className="btn primary" disabled={busy || !consent || (!review && !frames.length)}>
                {review ? 'Approve & publish' : `Request ${artist ? 'collector' : 'artist'} approval`}
              </button>
            </>
          )}
          {pending && <button type="button" className="btn ghost" disabled={busy}
            onClick={() => send('decline', { revision: pending.revision })}>{pending.mine ? 'Withdraw proposal' : 'Decline proposal'}</button>}
          {control.story && (!pending?.frames || published) && (
            <button type="button" className="text-link" disabled={busy} onClick={() => confirm(true)}>Revoke permission</button>
          )}
        </form>
      )}
      {error}
    </Modal>
  )
}

export function ProjectShowcase({ project }) {
  const { s, go, me } = useApp()
  const [open, show] = useState(false)
  const control = s.community?.controls.find((item) => item.project === project.id)
  if (!control) return null
  const { pending, published, story, options } = control
  const manage = !!story || options.length > 0
  const status = pending ? pending.mine ? 'Awaiting approval' : 'Review requested'
    : published ? 'Published' : story ? 'Unavailable' : 'Private'
  return (
    <section className="cm-project between wrap">
      <div>
        <h3 className="row">{published ? <Images size={17} /> : <Lock size={16} />} Project showcase</h3>
        <small>{status} · {manage ? 'Both approvals required' :
          me.role === 'collector' ? 'Add a healed photo or review a request from your artist.' : 'Add a shared design or tattoo photo to start.'}</small>
      </div>
      <div className="row wrap">
        {published && <button className="text-link" onClick={() => go('community/' + story)}>View story</button>}
        {manage && <button className="btn small" onClick={() => show(true)}>
          {pending ? 'Review proposal' : story ? 'Manage showcase' : 'Propose story'}
        </button>}
      </div>
      {open && manage && <Release key={pending?.revision || published?.revision || story || 'new'} project={project} control={control} close={() => show(false)} />}
    </section>
  )
}

export function Stories({ stories }) {
  const { s, go } = useApp()
  if (!stories.length) return <Empty title="No stories here yet">
    <p>Artists and collectors can share a project together, one approved chapter at a time.</p>
  </Empty>
  return (
    <div className="cm-stories">
      {stories.map((story) => (
        <button key={story.id} onClick={() => go('community/' + story.id)} className="stack">
          <span className="cm-strip">
            {story.frames.slice(-3).map((f) => <BpImg key={f.image} src={f.image} alt={stageName[f.kind]} loading="lazy" />)}
          </span>
          <span className="between">
            <strong>{story.title}</strong>
            <ArrowUpRight size={18} />
          </span>
          <small>
            {story.unread ? 'New chapter · ' : ''}{s.users.find((u) => u.id === story.artist)?.name} · {story.frames.length} {story.frames.length === 1 ? 'image' : 'images'}
          </small>
        </button>
      ))}
    </div>
  )
}

export function StoryDetail({ story }) {
  const { s, go } = useApp()
  const { save, busy, error } = useCommunityAction()
  const user = s.users.find((u) => u.id === story?.artist && !u.unavailable)
  if (!story || !user) return <Empty title="This story isn’t available">
    <button className="btn" onClick={() => go('community/stories')}>Browse stories</button>
  </Empty>
  const control = s.community.controls.find((v) => v.story === story.id)
  return (
    <article className="stack narrow cm-story">
      <span className="eyebrow">Project story / {stageName[story.frames.at(-1).kind]}</span>
      <h2>{story.title}</h2>
      <div className="between wrap">
        <Byline user={user} />
        {control ? <button className="btn" onClick={() => go('project/' + control.project)}>Manage project</button>
          : <button className="btn" aria-pressed={story.following} disabled={busy}
            onClick={() => save('follow', { story: story.id, follow: !story.following })}>
            {story.following ? <><Check size={16} /> Following story</> : <><Plus size={16} /> Follow story</>}
          </button>}
      </div>
      {error}
      {story.frames.map((f, i) => (
        <figure key={f.image}>
          <figcaption className="eyebrow">{String(i + 1).padStart(2, '0')} / {stageName[f.kind]}</figcaption>
          <BpImg src={f.image} alt={`${story.title} · ${stageName[f.kind]}`} loading="lazy" />
        </figure>
      ))}
      {story.unread && <button className="btn" disabled={busy} onClick={() => save('seen', { story: story.id, revision: story.revision })}>Mark as seen</button>}
      <div className="between wrap">
        <button className="text-link" onClick={() => go('community/stories')}>More stories</button>
        {!control && <SafetyActions user={user} story={story} />}
      </div>
    </article>
  )
}
