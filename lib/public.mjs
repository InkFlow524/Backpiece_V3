import { transaction } from './db.mjs'
import { loadNetwork } from './storage/network.mjs'
import { publicProjection } from './privacy.mjs'
import { catalogSharePublished } from './catalog-share.mjs'

function registeredClaims(network, kind, id) {
  if (kind === 'post') return network.posts.some((p) => p.id === id)
  return network.users.some((u) => u.handle === id.toLowerCase())
}

// Unlike the signed-in API, these routes can only read explicitly public work in
// the registered network. A demo session is never looked up or used here.
export async function published(kind, id, { catalog = false } = {}) {
  if (!['post', 'profile', 'image'].includes(kind) || !/^[-a-z0-9_.]{1,40}$/i.test(id)) return null
  if (catalog) return catalogSharePublished(kind, id)
  return transaction(async (sql) => {
    const network = await loadNetwork(sql, 'public')
    if (!network) {
      if (kind === 'image') return null
      if (kind === 'post') return catalogSharePublished(kind, id)
      return null
    }
    const { users, posts } = publicProjection(network)
    const visible = posts.filter((p) => p.privacy === 'public')
    if (kind === 'image') {
      const src = `/api/media/${id}`
      if (
        !users.some((u) => u.avatar === src || u.cover === src) &&
        !visible.some((p) => p.image === src || p.sequence?.includes(src))
      )
        return null
      const [file] = await sql("select content from media where id::text=$1 and network='public'", [id])
      return file?.content
    }
    const post = kind === 'post' ? visible.find((p) => p.id === id) : null
    const owner = users.find((u) => (kind === 'post' ? u.id === post?.author : u.handle === id.toLowerCase()))
    if (!owner || (kind === 'post' && !post)) {
      if (registeredClaims(network, kind, id)) return null
      if (kind === 'post') return catalogSharePublished(kind, id)
      return null
    }
    return {
      owner,
      post,
      portfolio: visible.filter((p) => p.author === owner.id && p !== post),
    }
  })
}