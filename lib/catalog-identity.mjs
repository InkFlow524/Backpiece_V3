import { catalog, seedSocial } from './seed.mjs'
import { hidden } from './privacy.mjs'
import { isCatalogMedia } from './privacy/media-publish.mjs'

let canonicalSeed

/** Frozen demo/catalog network used only for identity checks and share paths. */
export async function canonicalDemoSeed() {
  if (!canonicalSeed) canonicalSeed = seedSocial(await catalog())
  return canonicalSeed
}

export function seedCatalogUser(canonical, userId) {
  return canonical?.users.find((u) => u.id === userId) || null
}

export function seedCatalogPost(canonical, postId) {
  return canonical?.posts.find((p) => p.id === postId) || null
}

export function isSeedCatalogPost(post) {
  if (!post) return false
  if (post.synthetic) return true
  const media = [post.image, ...(post.sequence || [])].filter(Boolean)
  return media.length > 0 && media.every(isCatalogMedia)
}

/** Demo row still represents the same catalog persona (stable id, unchanged public identity). */
export function demoProfileMatchesSeed(current, seed, s) {
  if (!current || !seed || hidden(s, 'user', current.id)) return false
  return (
    current.handle === seed.handle &&
    current.name === seed.name &&
    current.role === seed.role
  )
}

export function demoPostMatchesSeed(current, seed, s) {
  if (!current || !seed || hidden(s, 'post', current.id)) return false
  if (current.privacy !== 'public' || seed.privacy !== 'public') return false
  return (
    current.author === seed.author &&
    current.image === seed.image &&
    current.title === seed.title &&
    JSON.stringify(current.sequence || []) === JSON.stringify(seed.sequence || [])
  )
}