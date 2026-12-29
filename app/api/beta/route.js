import { sql } from '../../../lib/db.mjs'

const roles = new Set(['collector', 'artist', 'studio', 'other'])
const devices = new Set(['iphone', 'ipad', 'both', 'web'])

function clean(value, max) {
  return String(value ?? '')
    .trim()
    .slice(0, max)
}

export async function POST(request) {
  const type = request.headers.get('content-type') || ''
  let body
  try {
    body = type.includes('application/json')
      ? await request.json()
      : Object.fromEntries(await request.formData())
  } catch {
    return Response.json({ error: 'Send the form as JSON.' }, { status: 400 })
  }
  const wantsHtml = !type.includes('application/json')

  if (clean(body.company, 80)) {
    return wantsHtml ? htmlRedirect('/beta?sent=1') : Response.json({ ok: true })
  }

  const name = clean(body.name, 80)
  const email = clean(body.email, 120).toLowerCase()
  const role = clean(body.role, 20)
  const device = clean(body.devices, 20)
  const note = clean(body.note, 1000)

  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !roles.has(role) || !devices.has(device)) {
    return wantsHtml
      ? htmlRedirect('/beta?error=1')
      : Response.json({ error: 'Check your name, email, role, and devices.' }, { status: 400 })
  }

  try {
    await sql(
      `insert into beta_interest (id, name, email, role, devices, note)
       values ($1, $2, $3, $4, $5, $6)
       on conflict ((lower(email))) do update
         set name = excluded.name,
             role = excluded.role,
             devices = excluded.devices,
             note = excluded.note,
             created_at = now()`,
      [crypto.randomUUID(), name, email, role, device, note],
    )
  } catch {
    return wantsHtml
      ? htmlRedirect('/beta?error=1')
      : Response.json({ error: 'Could not save your request. Email ryan@backpiece.app instead.' }, { status: 500 })
  }

  return wantsHtml ? htmlRedirect('/beta?sent=1') : Response.json({ ok: true })
}

function htmlRedirect(path) {
  return new Response(null, { status: 303, headers: { Location: path } })
}
