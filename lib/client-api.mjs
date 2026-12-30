/** Bundled mobile client: UI origin may differ from the API (cookies target the API host). */
export function apiOrigin() {
  if (typeof globalThis.window === 'undefined') return ''
  const raw = globalThis.window.__BACKPIECE_API_ORIGIN__
  return typeof raw === 'string' ? raw.replace(/\/$/, '') : ''
}

/** Public HTTPS links for /share (may match API host in loopback verification). */
export function publicWebOrigin() {
  if (typeof globalThis.window === 'undefined') return ''
  const raw = globalThis.window.__BACKPIECE_WEB_ORIGIN__
  if (typeof raw === 'string' && raw) return raw.replace(/\/$/, '')
  return apiOrigin()
}

export function isBundledClient() {
  return !!apiOrigin()
}

/** Paths that require the configured API origin when the UI is bundled locally. */
export function apiBackedPath(path) {
  return typeof path === 'string' && path.startsWith('/api')
}

export function resolveApiUrl(path) {
  if (!path || /^https?:/i.test(path)) return path
  const base = apiOrigin()
  if (!base || !path.startsWith('/')) return path
  if (apiBackedPath(path)) return `${base}${path}`
  return path
}