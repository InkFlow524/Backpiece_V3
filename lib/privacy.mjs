import { isCatalogMedia, memberMediaVisible } from './privacy/media-publish.mjs'

// Pure permission predicates shared by account, community, messages and public links.
// Only the server's network and session-selected actor supply authority.
const settings = (s, id) => s.privacySettings?.find((x) => x.id === id)
export const blocked = (s, a, b) =>
  !!s.blocks?.some(({ owner, user }) => (owner === a && user === b) || (owner === b && user === a))
export const hidden = (s, kind, id) =>
  !!s.moderation?.some((x) => x.kind === kind && x.target === id && x.hidden) ||
  (kind === 'user' && (
    !!s.users.find((u) => u.id === id)?.erased ||
    !!s.deletionRequests?.some((x) => x.owner === id && ['requested', 'reviewing'].includes(x.status))
  ))

export function canViewProfile(s, viewerId, ownerId) {
  if (!ownerId) return false
  if (viewerId === ownerId) return true
  return !hidden(s, 'user', ownerId) && !blocked(s, viewerId, ownerId) &&
    (!!viewerId || settings(s, ownerId)?.profile !== 'members')
}

export function canContact(s, from, to) {
  if (!from || !to || from === to || !canViewProfile(s, from, to) || hidden(s, 'user', from)) return false
  const inbox = settings(s, to)?.inbox
  if (inbox === 'closed') return false
  if (inbox === 'following') return !!s.users.find((u) => u.id === from)?.followers.includes(to)
  return true
}

export function assertContact(s, from, to) {
  if (!canContact(s, from, to)) throw Error('This member is unavailable for messages.')
}

export function canPublishMedia(s, owner, src) {
  if (!src) return true
  if (typeof src !== 'string' || hidden(s, 'user', owner)) return false
  if (!src.startsWith('/api/media/')) return src.startsWith('/art/') || src.startsWith('/flash/')
  const file = s.uploads?.find((f) => f.src === src)
  return !!file && file.owner === owner && file.purpose !== 'receipt' && !file.withdrawn
}

// The separate community showcase checks two-party approval for project photos.
// Legacy copies on public social surfaces are not evidence of such a release.
function socialImage(s, owner, src, viewer) {
  if (!canPublishMedia(s, owner, src)) return false
  if (isCatalogMedia(src)) return true
  if (!memberMediaVisible(s, owner, src, viewer)) return false
  if (!src?.startsWith('/api/media/')) return true
  return !s.projects?.some((p) => (p.kind !== 'flash' && p.image === src) ||
    p.materials?.some((m) => m.image === src) || p.sessions?.some((item) => item.image === src))
}

function postMediaVisible(s, post, viewer) {
  if (!post) return false
  const media = [post.image, ...(post.sequence || [])]
  if (media.some((src) => !src)) return false
  return media.every((src) => socialImage(s, post.author, src, viewer))
}

export function canViewPost(s, viewer, post) {
  if (!post || !canViewProfile(s, viewer, post.author) || hidden(s, 'post', post.id)) return false
  if (viewer === post.author) return true
  if (post.privacy !== 'public' && !(viewer && post.privacy === 'followers' &&
    s.users.find((u) => u.id === post.author)?.followers.includes(viewer))) return false
  return postMediaVisible(s, post, viewer)
}

/** Non-author audience may see post media (catalog or approved member uploads, not withdrawn). */
export function postMediaReadyForAudience(s, post) {
  return postMediaVisible(s, post, null)
}

function cleanUser(s, viewer, user) {
  if (!canViewProfile(s, viewer, user.id))
    return { id: user.id, role: user.role, name: 'Unavailable member', handle: '', unavailable: true,
      open: false, followers: [], styles: [], avatar: '', cover: '', bio: '', location: '', travel: '', policies: '' }
  return {
    ...user,
    followers: (user.followers || []).filter((id) => canViewProfile(s, viewer, id)),
    avatar: viewer === user.id || socialImage(s, user.id, user.avatar, viewer) ? user.avatar : '',
    cover: viewer === user.id || socialImage(s, user.id, user.cover, viewer) ? user.cover : '',
  }
}

function cleanPost(s, viewer, post) {
  return {
    ...post,
    credit: canViewProfile(s, viewer, post.credit) ? post.credit : '',
    likes: (post.likes || []).filter((id) => canViewProfile(s, viewer, id)),
    comments: (post.comments || []).filter((c) => !hidden(s, 'comment', c.id) && canViewProfile(s, viewer, c.author)),
  }
}

export function publicProjection(s) {
  return {
    users: s.users.filter((u) => canViewProfile(s, null, u.id)).map((u) => cleanUser(s, null, u)),
    posts: s.posts.filter((p) => canViewPost(s, null, p)).map((p) => {
      const { claimedBy, ...post } = cleanPost(s, null, p)
      return post
    }),
  }
}

function cleanMedia(s, viewer, item) {
  if (!item.image?.startsWith('/api/media/')) return item
  const upload = s.uploads.find((x) => x.src === item.image)
  if (upload && (upload.owner === viewer || (canViewProfile(s, viewer, upload.owner) &&
    canPublishMedia(s, upload.owner, item.image)))) return item
  return { ...item, image: '' }
}

export function protectView(s, me, data) {
  const visible = (id) => canViewProfile(s, me.id, id)
  const posts = data.posts.filter((p) => canViewPost(s, me.id, p)).map((p) => cleanPost(s, me.id, p))
  const ids = new Set(posts.map((p) => p.id))
  const notifications = data.notifications.filter((n) => {
    const [kind, id] = n.route.split('/')
    if (kind === 'post') return ids.has(id)
    if (['messages', 'profile', 'studio'].includes(kind)) return visible(id)
    if (kind === 'project') {
      const p = s.projects.find((item) => item.id === id)
      return !!p && visibleProject(s, me.id, p)
    }
    return true
  })
  const clean = (item) => cleanMedia(s, me.id, item)
  const studio = me.role === 'studio'
  const appointment = (row) => visibleProject(s, me.id, { artist: row.artist, collector: row.client })
  return {
    ...data, posts, notifications,
    ...(studio && data.business && { business: { ...data.business,
      bookings: data.business.bookings.filter(appointment), bookable: data.business.bookable.filter(appointment),
    } }),
    ...(studio && data.scheduling && { scheduling: { ...data.scheduling,
      projects: data.scheduling.projects.filter((p) => visibleProject(s, me.id, p)),
      settings: Object.fromEntries(Object.entries(data.scheduling.settings).filter(([id]) => visible(id))),
    } }),
    users: data.users.map((u) => cleanUser(s, me.id, u)),
    boards: data.boards.filter((b) => visible(b.owner)).map((b) => ({ ...b, posts: b.posts.filter((id) => ids.has(id)) })),
    messages: data.messages.filter((m) => visible(m.from) && visible(m.to) && !hidden(s, 'message', m.id)).map(clean),
    studios: data.studios.filter((st) => visible(st.id)).map((st) => ({
      ...st, members: st.members.filter((m) => visible(m.artist)), invitations: st.invitations.filter((i) => visible(i.artist)),
      image: st.id === me.id || socialImage(s, st.id, st.image, me.id) ? st.image : '',
    })),
    projects: data.projects.map((p) => ({ ...clean(p), sessions: p.sessions.map(clean), materials: p.materials.map(clean) })),
  }
}

export function guardAction(s, me, a) {
  if (a.type === 'notifyRead' || a.type === 'notifications.unsubscribe') return
  if (hidden(s, 'user', me.id)) throw Error('Your profile is on hold. Review Account & privacy.')
  for (const src of [a.avatar, a.cover, a.image, ...(Array.isArray(a.sequence) ? a.sequence : [])]) {
    if (src && s.uploads.some((file) => file.owner === me.id && file.withdrawn && file.src === src))
      throw Error('Sharing for this photograph was withdrawn.')
  }
  for (const target of [a.user, a.artist, a.collector, a.client, a.studio, a.credit]) {
    if (target && !canViewProfile(s, me.id, target)) throw Error('This member is unavailable.')
  }
  if (['like', 'comment', 'save', 'visibility', 'board'].includes(a.type) && a.id) {
    if (!canViewPost(s, me.id, s.posts.find((p) => p.id === a.id))) throw Error('This post is unavailable.')
  }
  const payment = ['stripe.confirm','stripe.retry'].includes(a.type)
    ? s.payments?.find((p) => p.id === a.payment && p.actor === me.id) : null
  const postId = payment?.post || (['project.claim', 'stripe.pay'].includes(a.type) && a.post)
  if (postId) {
    const post = s.posts.find((p) => p.id === postId)
    if (!canViewPost(s, me.id, post)) throw Error('This design is unavailable.')
    assertContact(s, me.id, post.author)
  }
  if (a.type === 'send') assertContact(s, me.id, a.user)
  if (a.type === 'create' && a.consent !== true) throw Error('Confirm your permission to share this work.')
  if (a.type === 'visibility' && a.privacy !== 'private') {
    const p = s.posts.find((post) => post.id === a.id && post.author === me.id)
    if (!p || ![p.image, ...(p.sequence || [])].every((src) => socialImage(s, me.id, src, me.id)))
      throw Error('This photograph is unavailable for sharing.')
  }
  // Resolve the same resource the domain handler will actually mutate. In
  // particular, never let an unrelated client-supplied project override a.id.
  const projectId = /^(project|schedule|finance)\./.test(a.type)
    ? a.id : payment?.project || (a.type === 'stripe.pay' && a.project)
  if (projectId) {
    const p = s.projects.find((item) => item.id === projectId)
    if (p && !visibleProject(s, me.id, p)) throw Error('This project is on hold.')
  }
}

function visibleProject(s, viewer, p) {
  return !blocked(s, p.collector, p.artist) && canViewProfile(s, viewer, p.artist) && canViewProfile(s, viewer, p.collector)
}
