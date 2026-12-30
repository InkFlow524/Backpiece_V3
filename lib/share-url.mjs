/** Canonical HTTPS origin for lightweight /share pages (never loopback in production links). */
export function normalizePublicOrigin(origin) {
  const raw = typeof origin === 'string' ? origin.trim().replace(/\/$/, '') : ''
  if (!raw) return ''
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(raw)) return raw
  if (raw.startsWith('http://')) return `https://${raw.slice(7)}`
  return raw
}

export function publicShareUrl(origin, path) {
  const base = normalizePublicOrigin(origin)
  const route = path.startsWith('/') ? path : `/${path}`
  return `${base}${route}`
}