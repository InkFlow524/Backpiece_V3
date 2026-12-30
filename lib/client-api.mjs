/** Bundled mobile client: UI origin may differ from the API (cookies target the API host). */
export function apiOrigin() {
  if (typeof globalThis.window === 'undefined') return ''
  const raw = globalThis.window.__BACKPIECE_API_ORIGIN__
  return typeof raw === 'string' ? raw.replace(/\/$/, '') : ''
}

export function isBundledClient() {
  return !!apiOrigin()
}

export function resolveApiUrl(path) {
  if (!path || /^https?:/i.test(path)) return path
  const base = apiOrigin()
  if (!base || !path.startsWith('/')) return path
  if (path.startsWith('/api/') || path === '/api') return `${base}${path}`
  return path
}