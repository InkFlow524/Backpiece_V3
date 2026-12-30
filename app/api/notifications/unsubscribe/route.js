import { transaction } from '../../../../lib/db.mjs'
import { unsubscribe } from '../../../../lib/notifications/dispatch.mjs'

export const runtime = 'nodejs'

function page(content, status = 200) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Backpiece · Email</title>
    <style>body{background:#101010;color:#f6f4ef;font:16px/1.5 system-ui;margin:12vh auto;padding:24px;max-width:420px}
    strong{color:#ff6248;letter-spacing:.14em}button{cursor:pointer;background:#ff6248;color:#101010;font:inherit;
    font-weight:700;padding:12px 20px;border:0;border-radius:30px}</style>
    <main><strong>BACKPIECE</strong><h1>Email notifications</h1>${content}</main></html>`, {
    status, headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    },
  })
}

// Email link scanners can GET safely. The confirmation form and RFC 8058
// one-click requests both POST to the same unguessable, single-purpose URL.
export async function GET() {
  return page(`<p>Turn off email notifications? You can still request account verification and recovery codes.</p>
    <form method="post"><button>Unsubscribe</button></form>`)
}

export async function POST(request) {
  const token = new URL(request.url).searchParams.get('token')
  if (!/^[\w-]{43}$/.test(token || '')) return page('<p>This link is incomplete.</p>', 400)
  try {
    await transaction(sql => unsubscribe(sql, token))
    return page('<p>If the link was active, email notifications have been turned off. You can check your settings in Backpiece.</p>')
  } catch {
    return page('<p>Please try again or turn off email in your notification settings.</p>', 503)
  }
}
