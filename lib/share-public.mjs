import { canViewProfile, canViewPost, postMediaReadyForAudience } from './privacy.mjs'
import { isCatalogMedia } from './privacy/media-publish.mjs'
import {
  demoPostMatchesSeed,
  demoProfileMatchesSeed,
  isSeedCatalogPost,
  seedCatalogPost,
  seedCatalogUser,
} from './catalog-identity.mjs'

/** Whether a live row might be catalog-backed (posts carry synthetic or /art media). */
export function isCatalogSharePost(post) {
  return isSeedCatalogPost(post)
}

export function isCatalogShareUser(user, canonical, userId = user?.id) {
  if (!userId || !canonical) return false
  return !!seedCatalogUser(canonical, userId)
}

export function sharePostRoute(post, { catalogId } = {}) {
  const id = catalogId || post?.id
  if (!id) return null
  const catalog = catalogId != null || isSeedCatalogPost(post)
  return catalog ? `/share/catalog/post/${id}` : `/share/post/${id}`
}

export function shareProfileRoute(user, { catalogHandle } = {}) {
  const handle = catalogHandle ?? user?.handle
  if (!handle) return null
  const catalog = catalogHandle != null || user?.synthetic
  return catalog ? `/share/catalog/profile/${handle}` : `/share/profile/${handle}`
}

function eligiblePostShare(s, post, demo, canonical) {
  if (!post || post.privacy !== 'public') return null
  if (!postMediaReadyForAudience(s, post)) return null
  if (!canViewPost(s, null, post)) return null
  if (demo) {
    const seed = seedCatalogPost(canonical, post.id)
    if (!seed || !isSeedCatalogPost(seed)) return null
    if (!demoPostMatchesSeed(post, seed, s)) return null
    return sharePostRoute(seed, { catalogId: seed.id })
  }
  if (isSeedCatalogPost(post)) return null
  return sharePostRoute(post)
}

function eligibleProfileShare(s, user, demo, canonical) {
  if (!user?.handle || !canViewProfile(s, null, user.id)) return null
  if (demo) {
    const seed = seedCatalogUser(canonical, user.id)
    if (!seed) return null
    if (!demoProfileMatchesSeed(user, seed, s)) return null
    return shareProfileRoute(seed, { catalogHandle: seed.handle })
  }
  if (seedCatalogUser(canonical, user.id)) return null
  return shareProfileRoute(user)
}

/** Server-side: attach authoritative publicShare paths to projected posts and profiles. */
export function projectPublicShare(s, view, demo, canonical = null) {
  return {
    ...view,
    posts: view.posts.map((p) => {
      const raw = s.posts.find((item) => item.id === p.id) || p
      const publicShare = eligiblePostShare(s, raw, demo, canonical)
      return publicShare ? { ...p, publicShare } : p
    }),
    users: view.users.map((u) => {
      const raw = s.users.find((item) => item.id === u.id) || u
      const publicShare = eligibleProfileShare(s, raw, demo, canonical)
      return publicShare ? { ...u, publicShare } : u
    }),
  }
}

/** Client UI: read server-stamped publicShare only. */
export function publicShareRoute(s, path) {
  const [kind, id] = path.split('/')
  if (!kind || !id) return null
  if (kind === 'post') return s.posts.find((p) => p.id === id)?.publicShare || null
  if (kind === 'profile') return s.users.find((u) => u.id === id)?.publicShare || null
  return null
}