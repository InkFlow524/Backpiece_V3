import { transaction } from '../../../../lib/db.mjs'
import { authorized, dispatch } from '../../../../lib/notifications/dispatch.mjs'

export const runtime = 'nodejs'

export async function POST(request) {
  const headers = { 'Cache-Control': 'no-store' }
  if (!authorized(request.headers.get('authorization')))
    return new Response(null, { status: 403, headers })
  try {
    return Response.json(await dispatch(transaction), { headers })
  } catch {
    return Response.json({ error: 'Unable to process deliveries.' }, { status: 503, headers })
  }
}
