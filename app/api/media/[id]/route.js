import { getMedia } from '../../../../lib/session.mjs'
export async function GET(req, { params }) {
  const bytes = await getMedia(req, (await params).id)
  if (!bytes) return new Response(null, { status: 404 })
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
}
