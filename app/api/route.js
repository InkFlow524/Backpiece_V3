import { NextResponse } from 'next/server'
import { handle, Problem, throttle } from '../../lib/session.mjs'

export const runtime = 'nodejs'
async function readBody(req, limit) {
  const chunks = []
  let length = 0
  for await (const chunk of req.body || []) {
    length += chunk.byteLength
    if (length > limit) throw new Problem('Request too large.', 413)
    chunks.push(chunk)
  }
  return new Response(Buffer.concat(chunks), {
    headers: { 'Content-Type': req.headers.get('content-type') || 'application/json' },
  })
}
export async function POST(req) {
  try {
    const site = req.headers.get('sec-fetch-site')
    if (
      req.headers.get('x-backpiece') !== '1' ||
      (site && !['same-origin', 'none'].includes(site)) ||
      (!site && (!req.headers.get('origin') || req.headers.get('origin') === 'null'))
    )
      throw new Problem('Open Backpiece directly.', 403)
    const multipart = req.headers.get('content-type')?.startsWith('multipart/form-data')
    const body = await readBody(req, multipart ? 3300000 : 32000)
    const form = multipart ? await body.formData() : null
    const file = form?.get('file')
    const a = form ? { type: 'upload', actor: form.get('actor') } : await body.json()
    if (!a || typeof a.type !== 'string' || (form && !file)) throw new Problem('Invalid request.')
    await throttle(req, a.type === 'open' ? 'reads' : 'actions', a.type === 'open' ? 1800 : 600)
    const { state, result, cookies } = await handle(req, a, file)
    const res = NextResponse.json({ state, result }, { headers: { 'Cache-Control': 'private, no-store' } })
    for (const [key, value] of Object.entries(cookies))
      res.cookies.set(key, value, {
        path: '/',
        httpOnly: true,
        secure: !!process.env.CURSOR_APP_ID || req.nextUrl.protocol === 'https:',
        sameSite: 'lax',
        maxAge: value ? 2592000 : 0,
      })
    return res
  } catch (e) {
    if (e instanceof Problem) return NextResponse.json({ error: e.message }, { status: e.status })
    if (e instanceof SyntaxError) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    console.error('Backpiece request failed:', e.name, e.code, e.stack?.split('\n').slice(1, 4))
    return NextResponse.json({ error: 'Couldn’t save this change. Try again.' }, { status: 500 })
  }
}
