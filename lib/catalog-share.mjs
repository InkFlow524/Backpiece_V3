import { catalog, seedSocial } from './seed.mjs'
import { publicProjection } from './privacy.mjs'

let catalogPublic

async function seedCatalogPublic() {
  if (!catalogPublic) {
    catalogPublic = publicProjection(seedSocial(await catalog()))
  }
  return catalogPublic
}

/** Synthetic catalog artwork and profiles for lightweight /share when the registered network has no copy yet. */
export async function catalogSharePublished(kind, id) {
  if (!['post', 'profile'].includes(kind) || !/^[-a-z0-9_.]{1,40}$/i.test(id)) return null
  const { users, posts } = await seedCatalogPublic()
  const post = kind === 'post' ? posts.find((p) => p.id === id) : null
  const owner = users.find((u) => (kind === 'post' ? u.id === post?.author : u.handle === id.toLowerCase()))
  if (!owner || (kind === 'post' && !post)) return null
  return {
    owner,
    post,
    portfolio: kind === 'post' ? posts.filter((p) => p.author === owner.id && p !== post) : posts.filter((p) => p.author === owner.id),
  }
}