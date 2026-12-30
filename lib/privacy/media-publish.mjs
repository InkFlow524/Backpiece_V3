import { now, uid } from '../common.mjs'

/** Catalog and demo imagery skip member upload review; member uploads need approval for public surfaces. */

export function isCatalogMedia(src) {
  return typeof src === 'string' && (src.startsWith('/art/') || src.startsWith('/flash/'))
}

export function memberUpload(s, src) {
  if (!src?.startsWith('/api/media/')) return null
  return s.uploads?.find((f) => f.src === src) || null
}

export function needsPublicMediaReview(s, owner, src) {
  if (!src || isCatalogMedia(src)) return false
  const file = memberUpload(s, src)
  return !!file && file.owner === owner && file.purpose !== 'receipt'
}

/** Whether a member upload may appear on public or signed-out surfaces for this viewer. */
export function memberMediaVisible(s, owner, src, viewer) {
  if (!src?.startsWith('/api/media/')) return isCatalogMedia(src)
  const file = memberUpload(s, src)
  if (!file || file.owner !== owner || file.purpose === 'receipt' || file.withdrawn) return false
  if (viewer === owner) return true
  return !!file.publicApproved
}

export function queuePublicMediaReview(s, { owner, uploadId, postId, kind = 'post' }) {
  const list = s.publicMediaReviews ??= []
  if (list.some((r) => r.uploadId === uploadId && r.status === 'pending')) return
  list.unshift({
    id: uid(),
    owner,
    uploadId,
    postId: postId || '',
    kind,
    status: 'pending',
    created: now(),
  })
}

export function approvePublicMedia(s, reviewId, reviewerId) {
  const item = s.publicMediaReviews?.find((r) => r.id === reviewId && r.status === 'pending')
  if (!item) throw Error('Review unavailable.')
  const file = s.uploads?.find((f) => f.id === item.uploadId)
  if (!file) throw Error('Upload unavailable.')
  file.publicApproved = true
  Object.assign(item, { status: 'approved', reviewer: reviewerId, updated: now() })
  return item
}

export function rejectPublicMedia(s, reviewId, reviewerId) {
  const item = s.publicMediaReviews?.find((r) => r.id === reviewId && r.status === 'pending')
  if (!item) throw Error('Review unavailable.')
  const file = s.uploads?.find((f) => f.id === item.uploadId)
  if (file && !file.withdrawn) file.withdrawn = now()
  if (item.postId) {
    const post = s.posts?.find((p) => p.id === item.postId)
    if (post) post.privacy = 'private'
  }
  Object.assign(item, { status: 'rejected', reviewer: reviewerId, updated: now() })
  return item
}