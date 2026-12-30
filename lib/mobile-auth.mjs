/** Mobile bundled client session transport (Bearer), separate from HttpOnly cookies on web. */
export function mobileBundledRequest(headers) {
  return headers.get?.('x-backpiece-client') === 'mobile' && headers.get?.('x-backpiece') === '1'
}

export function mobileBearerToken(req) {
  const auth = req.headers.get('authorization')
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim()
  const header = req.headers.get('x-backpiece-mobile-token')
  return header?.trim() || ''
}

export function mobileSessionFromCookies(cookies = {}) {
  if (cookies.bp_user) return cookies.bp_user
  if (cookies.bp_demo) return cookies.bp_demo
  return ''
}

export function mobileRevoked(cookies = {}) {
  return cookies.bp_user === '' || cookies.bp_demo === ''
}