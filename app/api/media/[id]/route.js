import {
  apiAccessOk,
  mobileCorsHeaders,
  mobilePreflightOk,
} from '../../../../lib/api-access.mjs'
import { getMedia } from '../../../../lib/session.mjs'

export async function OPTIONS(req) {
  if (!mobilePreflightOk(req)) return new Response(null, { status: 405 })
  return new Response(null, { status: 204, headers: mobileCorsHeaders(req, { preflight: true }) })
}

export async function GET(req, { params }) {
  const cors = mobileCorsHeaders(req)
  const origin = req.headers.get('origin')
  if (origin !== null && !apiAccessOk(req)) {
    return new Response(null, { status: 403, headers: cors })
  }
  const bytes = await getMedia(req, (await params).id)
  if (!bytes) return new Response(null, { status: 404, headers: cors })
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ...cors,
    },
  })
}