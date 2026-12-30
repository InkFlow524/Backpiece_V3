import { NextResponse } from 'next/server'
import {
  apiAccessOk,
  mobileBundledClient,
  mobileCorsHeaders,
  mobilePreflightOk,
} from '../../lib/api-access.mjs'
import { mobileRevoked, mobileSessionFromCookies } from '../../lib/mobile-auth.mjs'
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

export async function OPTIONS(req) {
  if (!mobilePreflightOk(req)) return new NextResponse(null, { status: 405 })
  return new NextResponse(null, { status: 204, headers: mobileCorsHeaders(req, { preflight: true }) })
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
    const bundled = mobileBundledClient(req.headers)
    const json = unchanged ? { unchanged, revision } : { state, result, viewer, revision }
    if (bundled) {
      const issued = mobileSessionFromCookies(cookies)
      if (issued) json.mobileSession = issued
      else if (mobileRevoked(cookies)) json.mobileRevoke = true
    }
    const res = NextResponse.json(json, {
      headers: { 'Cache-Control': 'private, no-store', ...mobileCorsHeaders(req) },
    })
    if (!bundled) {
      const crossSite = false
      for (const [key, value] of Object.entries(cookies))
        res.cookies.set(key, value, {
          path: '/',
          httpOnly: true,
          secure: crossSite || !!process.env.CURSOR_APP_ID || httpsRequest(req),
          sameSite: crossSite ? 'none' : 'lax',
          maxAge: value ? 2592000 : 0,
        })
    }
    return res
  } catch (e) {
    if (e instanceof Problem || e instanceof StorageError)
      return NextResponse.json(
        { error: e.message },
        { status: e.status, headers: mobileCorsHeaders(req) },
      )
    if (e instanceof SyntaxError) {
      return NextResponse.json(
        { error: 'Invalid request.' },
        { status: 400, headers: mobileCorsHeaders(req) },
      )
    }
    console.error('Backpiece request failed:', e.name, e.code, e.stack?.split('\n').slice(1, 4))
    return NextResponse.json(
      { error: 'Couldn’t save this change. Try again.' },
      { status: 500, headers: mobileCorsHeaders(req) },
    )
  }
}
