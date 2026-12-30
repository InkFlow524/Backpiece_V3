// Server-side publish gate for member-generated text (Guideline 1.2). Not a
// substitute for human review of reports; complements block/report/queue.
const PHRASES = [
  'kill yourself',
  'kys',
  'die in a fire',
  'rape you',
  'i will kill you',
  'i\'ll kill you',
]
const TOKEN = /\b[a-z0-9']+\b/g

function normalize(value) {
  return value
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/0/g, 'o')
    .replace(/\$/g, 's')
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function assertPublishableText(value) {
  const body = normalize(typeof value === 'string' ? value : '')
  if (!body) return
  for (const phrase of PHRASES) {
    if (body.includes(phrase)) throw blocked()
  }
  const tokens = new Set(body.match(TOKEN) || [])
  for (const token of tokens) {
    if (token.length >= 4 && token.includes(token[0].repeat(4))) throw blocked()
  }
}

function blocked() {
  throw Error('This language isn\'t allowed on Backpiece. Edit your message and try again.')
}