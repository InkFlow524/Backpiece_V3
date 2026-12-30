import { assertContact, hidden } from './privacy.mjs'
import { assertPublishableText } from './privacy/ugc-filter.mjs'

export const uid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export function text(value, max = 300, optional = false) {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v && !optional) throw Error('Please complete the required fields.')
  if (v.length > max) throw Error(`Please keep this to ${max} characters.`)
  return v
}
export function ugcText(value, max = 300, optional = false) {
  const v = text(value, max, optional)
  if (v) assertPublishableText(v)
  return v
}
function mediaId(src) {
  const match = typeof src === 'string' ? src.match(/^\/api\/media\/([^/]+)$/) : null
  return match?.[1] || ''
}

export function checkImage(s, me, src) {
  if (!src) return ''
  const id = mediaId(src)
  if (id && hidden(s, 'media', id)) throw Error('This image is unavailable.')
  if (!s.uploads.some((u) => u.owner === me.id && u.src === src && u.purpose !== 'receipt'))
    throw Error('Please upload an image you own. Private receipts cannot be shared.')
  return src
}
export function notify(s, to, value, route) {
  s.notifications.unshift({
    id: uid(),
    to,
    text: value,
    route,
    created: now(),
  })
}
export function message(s, from, to, value, image = '', project = '') {
  assertContact(s, from, to)
  const m = {
    id: uid(),
    from,
    to,
    text: value,
    image,
    project,
    created: now(),
  }
  s.messages.push(m)
  notify(
    s,
    to,
    `New message from ${s.users.find((u) => u.id === from)?.name || 'your artist'}`,
    `messages/${from}`,
  )
  return m
}
