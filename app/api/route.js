import { NextResponse } from 'next/server'
import { handle, Problem, throttle } from '../../lib/session.mjs'
import { finishStripe } from '../../lib/stripe/settle.mjs'
import { StorageError } from '../../lib/storage/network.mjs'

export const runtime = 'nodejs'

function httpsRequest(req) {
  return (
    req.nextUrl.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https'
  )
}

function apiAccessOk(req) {
  if (req.headers.get('x-backpiece') !== '1') return false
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
  // Grok Build rewrites both host headers to the provider address. Trust the
  // browser's allowed Fetch Metadata for HTTPS, retaining the legacy fallback
  // below when the browser sends no metadata or uses local HTTP.
  if (site && originUrl.protocol === 'https:') return true
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const canonical = process.env.NOTIFICATIONS_ORIGIN?.trim()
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
  if (!process.env.CURSOR_APP_ID && ['localhost', '127.0.0.1'].includes(originUrl.hostname)) return true
  return !process.env.CURSOR_APP_ID
}

async function readBody(req, limit) {
  const chunks = []
  let length = 0
  for await (const chunk of req.body || []) {
    length += chunk.byteLength
    if (length > limit) throw new Problem('Request too large.', 413)
    chunks.push(chunk)
  }
  return new Response(Buffer.concat(chunks), {
    headers: {
      'Content-Type': req.headers.get('content-type') || 'application/json',
    },
  })
}
export async function POST(req) {
  try {
    if (!apiAccessOk(req)) throw new Problem('Open Backpiece directly.', 403)
    const multipart = req.headers.get('content-type')?.startsWith('multipart/form-data')
    const body = await readBody(req, multipart ? 3300000 : 32000)
    const form = multipart ? await body.formData() : null
    const file = form?.get('file')
    const a = form
      ? {
          type: 'upload',
          actor: form.get('actor'),
          purpose: form.get('purpose'),
        }
      : await body.json()
    if (!a || typeof a.type !== 'string' || (form && !(file instanceof File)))
      throw new Problem('Invalid request.')
    if (a.purpose && form && !['receipt', 'artwork'].includes(a.purpose)) throw new Problem('Invalid upload purpose.')
    await throttle(req, a.type === 'open' ? 'reads' : 'actions', a.type === 'open' ? 1800 : 600)
    const { state, result, cookies, revision, viewer, unchanged } = await handle(req, a, file)
    await finishStripe(result)
    const res = NextResponse.json(
      unchanged ? { unchanged, revision } : { state, result, viewer, revision },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
    for (const [key, value] of Object.entries(cookies))
      res.cookies.set(key, value, {
        path: '/',
        httpOnly: true,
        secure: !!process.env.CURSOR_APP_ID || httpsRequest(req),
        sameSite: 'lax',
        maxAge: value ? 2592000 : 0,
      })
    return res
  } catch (e) {
    if (e instanceof Problem || e instanceof StorageError)
      return NextResponse.json({ error: e.message }, { status: e.status })
    if (e instanceof SyntaxError) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    console.error('Backpiece request failed:', e.name, e.code, e.stack?.split('\n').slice(1, 4))
    return NextResponse.json({ error: 'Couldn’t save this change. Try again.' }, { status: 500 })
  }
}
