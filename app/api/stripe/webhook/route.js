import { webhook } from '../../../../lib/stripe/settle.mjs'

export const runtime = 'nodejs'
export async function POST(req) {
  return webhook(req)
}
