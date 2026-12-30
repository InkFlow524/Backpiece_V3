import { checkImage, now, notify, text, ugcText, uid } from '../common.mjs'
import { blocked, canPublishMedia, canViewProfile, hidden } from '../privacy.mjs'
import { isCatalogMedia, memberMediaVisible } from '../privacy/media-publish.mjs'

const participant = (p, id) => p.artist === id || p.collector === id
const stages = ['revision', 'progress', 'work', 'healed']
const demoArt = new Set([
  '/art/undertow-stencil.webp',
  '/art/undertow-lines.webp',
  '/art/undertow-session.webp',
  '/art/red-sun.webp',
])

// Index the sources once per request. An upload reused in a private draft or
// another project must not become publishable by attaching it a second time.
export function projectImages(s) {
  const sources = new Map()
  for (const p of s.projects ?? []) {
    function mark(src, allowed) {
      if (!src) return
      if (!allowed || (sources.has(src) && sources.get(src) !== p.id)) sources.set(src, null)
      else sources.set(src, p.id)
    }
    if (p.kind !== 'flash') mark(p.image, true)
    for (const m of p.materials) mark(m.image, m.private === false && stages.includes(m.kind))
    for (const t of p.sessions) mark(t.image, !t.private)
  }
  return sources
}

export function guardCommunityPost(s, me, a) {
  if (!['create', 'visibility', 'editProfile'].includes(a.type)) return
  const post = a.type === 'visibility' ? s.posts.find((p) => p.id === a.id && p.author === me.id) : a
  if (!post || (a.type === 'visibility' && a.privacy === 'private')) return
  const images = a.type === 'editProfile'
    ? [a.avatar !== me.avatar && a.avatar, a.cover !== me.cover && a.cover]
    : [post.image, ...(Array.isArray(post.sequence) ? post.sequence : [])]
  const projectMedia = projectImages(s)
  if (images.some((src) => typeof src === 'string' && src.startsWith('/api/media/') && projectMedia.has(src)))
    throw Error('Use Project showcase to request permission for project photos.')
}

function active(s, p) {
  return ['active', 'completed'].includes(p.status)
    && s.users.some((u) => u.id === p.artist && u.role === 'artist')
    && s.users.some((u) => u.id === p.collector && u.role === 'collector')
    && !hidden(s, 'user', p.artist) && !hidden(s, 'user', p.collector)
    && !blocked(s, p.artist, p.collector)
}

function photos(s, p, sources, viewer = null) {
  const list = [
    ...p.materials.filter((m) => m.private === false && stages.includes(m.kind)),
    ...p.sessions.filter((t) => !t.private).map((t) => ({ ...t, author: p.artist, kind: 'progress' })),
  ].sort((a, b) => a.created.localeCompare(b.created))
  const result = []
  for (const { id, author, image, kind } of list) {
    if (!image || sources.get(image) !== p.id || !participant(p, author)) continue
    if (author !== p.artist && kind !== 'healed') continue
    if (result.some((item) => item.image === image)) continue
    // The four catalog photographs are static, already-public demo artwork.
    const sample = p.artist === 'artist' && p.collector === 'collector'
      && ['sleeve', 'keepsake'].includes(p.id) && author === p.artist && demoArt.has(image)
    if (!sample && !s.uploads.some((file) => file.src === image && file.owner === author)) continue
    if (!canPublishMedia(s, author, image)) continue
    if (!sample && !isCatalogMedia(image) && !memberMediaVisible(s, author, image, viewer)) continue
    result.push({ id, author, image, kind })
  }
  return result
}

function matches(revision, options) {
  return revision?.frames.length > 0 && revision.frames.every(({ id, image, kind, author }) =>
    options.some((v) => v.id === id && v.image === image && v.kind === kind && v.author === author))
}

function approved(story, options) {
  const live = story?.live
  return matches(live, options) && live.approvals?.[story.artist] && live.approvals?.[story.collector]
}

function canRead(s, p, viewer) {
  return !blocked(s, viewer, p.artist) && !blocked(s, viewer, p.collector)
    && canViewProfile(s, viewer, p.artist)
}

function validStory(p, story) {
  return p && p.artist === story.artist && p.collector === story.collector
}

export function projectStories(s, me, sources) {
  const stories = [], controls = []
  const byProject = new Map((s.showcases ?? []).map((story) => [story.project, story]))
  for (const p of s.projects ?? []) {
    const story = byProject.get(p.id)
    const mine = participant(p, me.id)
    if ((!mine && !story?.live) || (story && !validStory(p, story))) continue
    const available = active(s, p) && !(story && hidden(s, 'story', story.id))
    const publicOptions = available ? photos(s, p, sources, null) : []
    const pickerOptions = available ? photos(s, p, sources, me.id) : []
    const live = approved(story, publicOptions)
    if (mine && (available || story)) {
      const pending = story?.pending
      controls.push({
        project: p.id, story: story?.id, available,
        options: pickerOptions.filter((f) => f.author === me.id || story?.live?.frames.some((v) => v.id === f.id)),
        published: live ? { title: story.live.title, frames: story.live.frames.map((f) => f.id), revision: story.live.id } : null,
        pending: pending ? {
          revision: pending.id, mine: pending.by === me.id,
          ...(matches(pending, pickerOptions) ? { title: pending.title, frames: pending.frames.map(({ image, kind }) => ({ image, kind })) } : {}),
        } : null,
      })
    }
    if (!live || !canRead(s, p, me.id)) continue
    const follow = story.followers.find((item) => item.id === me.id)
    // Explicit projection: never expose collector, project id, source ids,
    // project dates, drafts, notes, follow lists, or private accounting data.
    const frames = story.live.frames.filter((f) =>
      demoArt.has(f.image) || isCatalogMedia(f.image) || memberMediaVisible(s, f.author, f.image, me.id))
    if (!frames.length) continue
    stories.push({
      id: story.id, artist: p.artist, title: story.live.title, published: story.live.published,
      frames: frames.map(({ image, kind }) => ({ image, kind })),
      following: !!follow, unread: !!follow && follow.seen !== story.live.id,
      revision: story.live.id,
    })
  }
  return { stories: stories.sort((a, b) => b.published.localeCompare(a.published)), controls }
}

export function communityMediaVisible(data, src) {
  return !!src && !!data.community?.stories.some((story) => story.frames.some((f) => f.image === src))
}

function remove(s, story) {
  s.showcases = s.showcases.filter((item) => item !== story)
}

export function withdrawCommunityMedia(s, src) {
  for (const story of s.showcases ?? []) {
    if ([story.live, story.pending].some((v) => v?.frames.some((f) => f.image === src))) remove(s, story)
  }
}

export function disconnectCommunity(s, id, other) {
  for (const story of s.showcases ?? []) {
    if (participant(story, id) && (!other || participant(story, other))) remove(s, story)
    else if (!other || participant(story, other)) story.followers = story.followers.filter((u) => u.id !== id)
    else if (participant(story, id)) story.followers = story.followers.filter((u) => u.id !== other)
  }
  if (!other) {
    if (s.communityProfiles) s.communityProfiles = s.communityProfiles.filter((u) => u.id !== id)
    if (s.communityEntries) s.communityEntries = s.communityEntries.filter((entry) => entry.owner !== id)
  }
}

export function actShowcase(s, me, a) {
  const unavailable = 'This story is unavailable.'
  const following = ['community.follow', 'community.seen'].includes(a.type)
  let story = (s.showcases ?? []).find((v) => following ? v.id === a.story : v.project === a.id)
  const p = s.projects.find((item) => item.id === (following ? story?.project : a.id))
  if (!p || (story && !validStory(p, story))) throw Error(unavailable)
  const mine = participant(p, me.id)
  if (!following && !mine) throw Error(unavailable)
  if (a.type === 'community.revoke' && story && a.story === story.id) {
    remove(s, story)
    return { message: 'Story and sharing permissions removed' }
  }
  if (!active(s, p) || (story && hidden(s, 'story', story.id))) throw Error(unavailable)
  const publicOptions = photos(s, p, projectImages(s), null)
  const pickerOptions = photos(s, p, projectImages(s), me.id)
  if (following) {
    if (!approved(story, publicOptions) || !canRead(s, p, me.id) || mine) throw Error(unavailable)
    const follower = story.followers.find((v) => v.id === me.id)
    if (a.type === 'community.seen') {
      if (!follower || a.revision !== story.live.id) throw Error(unavailable)
      follower.seen = a.revision
    } else if (a.follow === false) story.followers = story.followers.filter((u) => u !== follower)
    else if (a.follow !== true) throw Error(unavailable)
    else if (!follower) story.followers.push({ id: me.id, seen: story.live.id })
    return {}
  }
  const recipient = me.id === p.artist ? p.collector : p.artist
  const route = 'project/' + p.id
  if (a.type === 'community.propose') {
    if (a.consent !== true) throw Error('Confirm permission before requesting a review.')
    if (story?.pending || (story && (!approved(story, publicOptions) || a.revision !== story.live.id)))
      throw Error('The story has changed. Review it again.')
    if (!story && a.revision) throw Error(unavailable)
    const title = ugcText(a.title, 80)
    if (!Array.isArray(a.frames) || !a.frames.length || a.frames.length > 20)
      throw Error('Choose up to 20 shared images.')
    const frames = pickerOptions.filter((f) => a.frames.includes(f.id)
      && (f.author === me.id || story?.live.frames.some((v) => v.id === f.id)))
    if (frames.length !== a.frames.length) throw Error('Choose only your own shared images or approved stages.')
    for (const f of frames) if (f.author === me.id && !demoArt.has(f.image)) checkImage(s, me, f.image)
    if (story && story.live.title === title && frames.map((f) => f.id).join() === story.live.frames.map((f) => f.id).join())
      throw Error('Choose a new title or change the selected stages.')
    if (!story) {
      story = { id: uid(), artist: p.artist, collector: p.collector, project: p.id, followers: [] }
      ;(s.showcases ??= []).push(story)
    }
    story.pending = { id: uid(), title, frames, by: me.id, approvals: { [me.id]: now() } }
    notify(s, recipient, 'A project showcase is ready for your review.', route)
    return { message: 'Sent for approval', revision: story.pending.id }
  }
  const pending = story?.pending
  if (!pending || a.revision !== pending.id) throw Error(unavailable)
  if (a.type === 'community.decline') {
    delete story.pending
    if (!story.live) remove(s, story)
    return { message: 'Proposal removed' }
  }
  if (a.type !== 'community.approve' || a.consent !== true || pending.by !== recipient
    || !pending.approvals[recipient] || !matches(pending, publicOptions)) throw Error(unavailable)
  const published = now()
  story.live = { ...pending, published, approvals: { ...pending.approvals, [me.id]: published } }
  delete story.pending
  notify(s, recipient, 'Your project showcase was approved.', route)
  return { message: 'Story published', id: story.id }
}

// Demo only: model both decisions rather than implicitly opting existing projects in.
export function seedStory(s) {
  const p = s.projects.find((v) => v.id === 'sleeve')
  if (!p || s.showcases?.length) return
  const frames = photos(s, p, projectImages(s)).filter((v) => demoArt.has(v.image)).map((v) => v.id)
  if (!frames.length) return
  const count = s.notifications.length
  const { revision } = actShowcase(s, s.users.find((u) => u.id === p.artist), {
    type: 'community.propose', id: p.id, title: 'Undertow · Building a sleeve', frames, consent: true,
  })
  actShowcase(s, s.users.find((u) => u.id === p.collector), {
    type: 'community.approve', id: p.id, revision, consent: true,
  })
  s.notifications.splice(0, s.notifications.length - count)
}
