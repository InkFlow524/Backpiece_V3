import { mobileBundledClient, mobileCorsHeaders } from '../../../../lib/api-access.mjs'
import { getMedia } from '../../../../lib/session.mjs'

export async function OPTIONS(req) {
  if (!mobileBundledClient(req.headers)) return new Response(null, { status: 405 })
  return new Response(null, { status: 204, headers: mobileCorsHeaders(req) })
}

export async function GET(req, { params }) {
  const bytes = await getMedia(req, (await params).id)
  if (!bytes) return new Response(null, { status: 404, headers: mobileCorsHeaders(req) })
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ...mobileCorsHeaders(req),
    },
  })
}