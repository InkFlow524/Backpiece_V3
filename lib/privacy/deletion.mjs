import { randomBytes } from 'node:crypto'
import { now } from '../common.mjs'
import { disconnectCommunity } from '../community.mjs'

/** Authorized erasure after deletion review — not the same as hiding pending review. */
export async function completeMemberDeletion(sql, s, ownerId) {
  const user = s.users.find((u) => u.id === ownerId)
  if (!user || user.erased) throw Error('Member unavailable.')

  disconnectCommunity(s, ownerId)

  Object.assign(user, {
    name: 'Deleted member',
    handle: `deleted-${ownerId.slice(0, 8)}`,
    bio: '',
    location: '',
    travel: '',
    policies: '',
    avatar: '',
    cover: '',
    open: false,
    followers: [],
    styles: [],
    unavailable: true,
    erased: true,
  })

  for (let i = s.posts.length - 1; i >= 0; i--) {
    if (s.posts[i].author === ownerId) s.posts.splice(i, 1)
  }
  // Project ledgers, payments and studio records stay for required financial history.
  s.messages = (s.messages || []).filter((m) => m.from !== ownerId && m.to !== ownerId)
  s.blocks = (s.blocks || []).filter((b) => b.owner !== ownerId && b.user !== ownerId)

  for (const file of s.uploads || []) {
    if (file.owner === ownerId && file.purpose !== 'receipt') {
      file.withdrawn = file.withdrawn || now()
      file.publicApproved = false
    }
  }
  s.publicMediaReviews = (s.publicMediaReviews || []).filter((r) => r.owner !== ownerId)

  const tombstone = `deleted+${ownerId.replace(/-/g, '').slice(0, 12)}@backpiece.invalid`
  await sql('delete from sessions where actor=$1', [ownerId])
  await sql(
    'update accounts set email=$2, password_hash=$3, deletion_requested_at=now() where id=$1',
    [ownerId, tombstone, randomBytes(32).toString('hex')],
  )
}