import { now } from './common.mjs'
import { blocked, canPublishMedia, canViewPost, canViewProfile } from './privacy.mjs'
import { actShowcase, projectImages, projectStories, seedStory } from './community/showcases.mjs'

export {
  communityMediaVisible,
  disconnectCommunity,
  guardCommunityPost,
  projectImages,
  withdrawCommunityMedia,
} from './community/showcases.mjs'

const themes = [
  { kind: 'work', name: 'Follow the form', brief: 'Choose a finished piece shaped by the curve of the body.' },
  { kind: 'progress', name: 'Between sittings', brief: 'Show the structure under a piece, before the last pass.' },
  { kind: 'healed', name: 'Settled in', brief: 'Show how pigment, texture and negative space look after healing.' },
]

// Monthly calls, not popularity contests. All dates and eligibility come from
// the server, including when an old tab submits after a round has closed.
function round(time) {
  const d = new Date(time)
  return {
    ...themes[d.getUTCMonth() % themes.length],
    id: d.toISOString().slice(0, 7),
    closes: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString(),
  }
}

function eligible(s, viewer, post, sources) {
  return post.privacy === 'public' && post.image && post.kind !== 'flash'
    && [post.image, ...(post.sequence ?? [])].every((src) => canPublishMedia(s, post.author, src)
      && !(src.startsWith('/api/media/') && sources.has(src)))
    && canViewProfile(s, viewer, post.author) && canViewPost(s, viewer, post)
    && !(post.credit && blocked(s, viewer, post.credit))
}

function challenges(s, me, work) {
  const current = round(now())
  const posts = new Map(work.map((post) => [post.id, post]))
  const rounds = new Map([[current.id, { ...current, entries: [] }]])
  for (const item of s.communityEntries ?? []) {
    const post = posts.get(item.post)
    const prompt = round(item.created)
    const visible = post?.author === item.owner && post.kind === prompt.kind
    if (!visible && item.owner !== me.id) continue
    if (!rounds.has(prompt.id)) rounds.set(prompt.id, { ...prompt, entries: [] })
    const study = rounds.get(prompt.id)
    if (visible) study.entries.push(post.id)
    if (item.owner === me.id) study.mine = { id: item.id, post: visible ? post.id : null }
  }
  return [...rounds.values()].sort((a, b) => b.id.localeCompare(a.id))
}

function submit(s, me, a) {
  const created = now()
  const prompt = round(created)
  const post = s.posts.find((p) => p.id === a.post && p.author === me.id)
  if (a.round !== prompt.id) throw Error('This challenge has closed.')
  if (!post || post.kind !== prompt.kind || !eligible(s, me.id, post, projectImages(s)) || a.consent !== true)
    throw Error('Choose your own matching public post and confirm the entry.')
  const id = `${prompt.id}:${me.id}`
  if (s.communityEntries?.some((item) => item.id === id))
    throw Error('Withdraw your existing entry before choosing another.')
  ;(s.communityEntries ??= []).push({ id, owner: me.id, post: post.id, created })
  return { message: 'Added to the challenge' }
}

// Achievements are recomputed from evidence, never points, spend, reviews,
// follower counts or posting frequency. Only explicitly selected labels leave
// the owner projection, never the source projects or progress counts.
function milestones(s, user) {
  const badges = []
  const add = (id, name, detail, earned) => badges.push({ id, name, detail, earned: !!earned })
  if (user.role === 'studio') {
    const roster = s.studios?.find((st) => st.id === user.id)?.members ?? []
    const present = (kind) => roster.some((v) => v.kind === kind && canViewProfile(s, user.id, v.artist)
      && s.users.some((member) => member.id === v.artist && member.role === 'artist'))
    add('home', 'House artists', 'A resident artist accepted a place in your studio.', present('resident'))
    add('host', 'Guest host', 'A visiting artist accepted your invitation.', present('guest'))
    return badges
  }
  const artist = user.role === 'artist'
  const done = (s.projects ?? []).filter((p) => p[user.role] === user.id
    && p.status === 'completed' && p.sessions.length && canViewProfile(s, user.id, artist ? p.collector : p.artist))
  const healed = done.filter((p) => p.materials.some((m) => m.kind === 'healed' && m.author === p.collector
    && m.private === false && m.image && canPublishMedia(s, m.author, m.image)))
  const styles = new Set(done.map((p) => p.style?.trim().toLowerCase()).filter(Boolean))
  add('first', artist ? 'Final pass' : 'First piece', 'Completed a tattoo project together.', done.length)
  add('chapter', artist ? 'Body of work' : 'Personal collection', 'Three projects brought to completion.', done.length >= 3)
  add('series', artist ? 'Long-form artist' : 'Long-form collector',
    'Completed one piece across at least three sittings.', done.some((p) => p.sessions.length >= 3))
  add('healed', artist ? 'Healed on record' : 'Healed chapter',
    'The collector added a healed photo to a completed project.', healed.length)
  if (artist) {
    add('care', 'Beyond the chair', 'Shared aftercare and received a healed photo on the same finished piece.',
      healed.some((p) => p.aftercare?.length))
    add('return', 'Returning clients', 'Finished distinct projects with a returning collector.',
      new Set(done.map((p) => p.collector)).size < done.length)
    add('focus', 'Signature practice', 'Completed one style with three different collectors.',
      [...styles].some((style) => new Set(done.filter((p) => p.style?.trim().toLowerCase() === style).map((p) => p.collector)).size >= 3))
  } else {
    add('voices', 'Many hands', 'Finished pieces with different artists.', new Set(done.map((p) => p.artist)).size >= 2)
    add('styles', 'Style explorer', 'Completed work in three distinct styles.', styles.size >= 3)
  }
  return badges
}

function display(s, me, a) {
  const earned = new Set(milestones(s, me).filter((b) => b.earned).map((b) => b.id))
  if (!Array.isArray(a.badges) || a.badges.length > 3 || a.badges.length !== new Set(a.badges).size
    || a.badges.some((id) => !earned.has(id))) throw Error('Choose up to three earned milestones.')
  const existing = s.communityProfiles?.find((p) => p.id === me.id)
  if (existing) existing.badges = [...a.badges]
  else (s.communityProfiles ??= []).push({ id: me.id, badges: [...a.badges] })
  return { message: a.badges.length ? 'Profile milestones updated' : 'Milestones hidden' }
}

export function viewCommunity(s, me) {
  const sources = projectImages(s)
  const work = s.posts.filter((p) => eligible(s, me.id, p, sources))
  const profiles = []
  const members = new Map(s.users.map((u) => [u.id, u]))
  for (const profile of s.communityProfiles ?? []) {
    const owner = members.get(profile.id)
    if (!owner || !profile.badges.length || !canViewProfile(s, me.id, profile.id)) continue
    const badges = milestones(s, owner).filter((b) => b.earned && profile.badges.includes(b.id)).map(({ id, name }) => ({ id, name }))
    if (badges.length) profiles.push({ id: profile.id, badges })
  }
  return {
    community: {
      ...projectStories(s, me, sources),
      profiles, milestones: milestones(s, me), work: work.map((p) => p.id),
      challenges: challenges(s, me, work),
      studios: (s.studios ?? []).filter((st) => canViewProfile(s, me.id, st.id)).map((st) => st.id),
    },
  }
}

export function actCommunity(s, me, a) {
  switch (a.type) {
    case 'community.display': return display(s, me, a)
    case 'community.enter': return submit(s, me, a)
    case 'community.withdraw': {
      const entry = s.communityEntries?.find((v) => v.id === a.id && v.owner === me.id)
      if (!entry) throw Error('This entry is unavailable.')
      s.communityEntries = s.communityEntries.filter((v) => v !== entry)
      return { message: 'Entry withdrawn' }
    }
    default: return actShowcase(s, me, a)
  }
}

export function seedCommunity(s) {
  seedStory(s)
  const created = now()
  const prompt = round(created)
  const included = new Set()
  for (const post of s.posts) {
    if (!post.synthetic || post.kind !== prompt.kind || included.has(post.author) || included.size >= 3) continue
    included.add(post.author)
    const id = `${prompt.id}:${post.author}`
    if (!s.communityEntries?.some((e) => e.id === id))
      (s.communityEntries ??= []).push({ id, owner: post.author, post: post.id, created })
  }
}
