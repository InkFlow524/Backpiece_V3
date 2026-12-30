/** Request gate for POST /api — shared by route handler and tests. */
export function mobileBundledClient(headers) {
  return headers.get('x-backpiece-client') === 'mobile' && headers.get('x-backpiece') === '1'
}

function httpsRequest(req) {
  return (
    req.nextUrl?.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https'
  )
}

export function apiAccessOk(req, env = process.env) {
  if (req.headers.get('x-backpiece') !== '1') return false
  if (mobileBundledClient(req.headers)) {
    const allowed = env.BACKPIECE_MOBILE_API_HOST?.trim() || env.NOTIFICATIONS_ORIGIN?.trim()
    if (allowed) {
      try {
        const host = new URL(allowed.startsWith('http') ? allowed : `https://${allowed}`).host
        if (req.headers.get('host')?.split(',')[0]?.trim() === host) return true
      } catch {
        return false
      }
    }
    // Bundled clients call the API cross-origin; file:// and null origins omit usable Origin.
    const origin = req.headers.get('origin')
    const auth = req.headers.get('authorization')?.startsWith('Bearer ')
    if (auth && (httpsRequest(req) || !env.CURSOR_APP_ID)) return true
    if (origin === null || origin === 'null' || origin === undefined)
      return httpsRequest(req) || !env.CURSOR_APP_ID || auth
    if (origin.startsWith('capacitor://') || origin.startsWith('file://')) return true
  }
  const site = req.headers.get('sec-fetch-site')
  if (site !== null && !['same-origin', 'none'].includes(site)) return false
  const origin = req.headers.get('origin')
  if (origin === null) return !!site
  let originUrl
  try {
    originUrl = new URL(origin)
  } catch {
    return false
  }
  if (originUrl.origin !== origin || !['https:', 'http:'].includes(originUrl.protocol)) return false
  if (site && originUrl.protocol === 'https:') return true
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const canonical = env.NOTIFICATIONS_ORIGIN?.trim()
  if (forwardedHost && originUrl.host === forwardedHost) return true
  if (canonical) {
    try {
      if (originUrl.origin === new URL(canonical).origin) return true
    } catch {
      return false
    }
  }
  const host = req.headers.get('host')?.split(',')[0]?.trim()
  if (host && originUrl.host === host) return true
  if (!env.CURSOR_APP_ID && ['localhost', '127.0.0.1'].includes(originUrl.hostname)) return true
  return !env.CURSOR_APP_ID
}

export function mobileCorsHeaders(req) {
  if (!mobileBundledClient(req.headers)) return {}
  const origin = req.headers.get('origin')
  const allow = origin && origin !== 'null' ? origin : 'null'
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, content-type, x-backpiece, x-backpiece-client, x-backpiece-mobile-token, x-backpiece-viewer',
    Vary: 'Origin',
  }
}