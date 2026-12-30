// Run only against an isolated local server sharing BACKPIECE_ACCEPTANCE_DATABASE_URL.
import { request } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { approvePost, issueRegistrationInvite, registrationFields } from './acceptance-invite.mjs'

const origin = process.env.BASE_URL || 'http://localhost:3300'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
const run = crypto.randomUUID().slice(0, 8)
const password = crypto.randomUUID()
const clients = []
async function browser() {
  const http = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: {
      'X-Backpiece': '1',
      Origin: origin,
      'Sec-Fetch-Site': 'same-origin',
      'X-Real-Ip': crypto.randomUUID(),
    },
  })
  clients.push(http)
  let actor
  async function act(type, fields = {}, ok = true) {
    const r = await http.post('/api', { data: { actor, type, ...fields } })
    const json = await r.json()
    if (!ok) {
      assert.ok(!r.ok() && r.status() < 500, `Expected rejection for ${type}`)
      return json
    }
    assert.ok(r.ok(), `${type}: ${JSON.stringify(json.error)}`)
    actor = json.state.me
    return json
  }
  const upload = async () => {
    const r = await http.post('/api', {
      multipart: {
        actor,
        file: { name: 'ink.webp', mimeType: 'image/webp', buffer: await readFile('public/art/relic.webp') },
      },
    })
    assert.ok(r.ok(), await r.text())
    return (await r.json()).result.src
  }
  return {
    act,
    upload,
    media: async (src) => (await http.get(src)).status(),
    html: async (src) => (await http.get(src)).text(),
    get id() {
      return actor
    },
  }
}
const credentials = (handle) => ({ email: `${handle}@example.invalid`, password })
async function account(role) {
  const b = await browser()
  const handle = role + crypto.randomUUID().slice(0, 8)
  const fields = registrationFields({
    handle,
    name: `${role} ${run}`,
    role,
    password,
    invite: issueRegistrationInvite(`${handle}@example.invalid`),
  })
  const { state } = await b.act('register', fields)
  assert.equal(state.demo, false)
  b.handle = handle
  return b
}
try {
  const reject = await browser()
  const handle = 'reject' + crypto.randomUUID().slice(0, 8)
  await reject.act(
    'register',
    { ...registrationFields({ handle, name: 'Reject', role: 'collector', password, invite: 'f'.repeat(64) }) },
    false,
  )
  const bare = await browser()
  await bare.act(
    'register',
    { ...credentials(handle), handle, name: 'Bare', role: 'collector', adult: 'yes' },
    false,
  )
  const artist = await account('artist'),
    client = await account('collector'),
    other = await account('collector')
  const demo = await browser()
  assert.equal((await demo.act('open')).state.demo, true)
  const img = await artist.upload()
  assert.equal(await artist.media(img), 200)
  assert.equal(await other.media(img), 404)
  assert.equal(await demo.media(img), 404)
  const post = {
    kind: 'work',
    image: img,
    title: 'A study',
    style: 'Blackwork',
    placement: 'Arm',
    consent: true,
    privacy: 'followers',
  }
  await client.act('create', post, false)
  const work = (await artist.act('create', post)).result.id
  assert.equal(await client.media(img), 404)
  await client.act('follow', { user: artist.id })
  assert.equal(await client.media(img), 404, 'Following does not bypass media review')
  await approvePost(origin, work)
  assert.equal(await client.media(img), 200)
  const publicImage = img.replace('/api/media/', '/api/public-image/')
  assert.equal(await demo.media(publicImage), 404)
  assert.ok(!(await demo.html('/share/profile/' + artist.handle)).includes('A study'))
  await client.act('board', { id: work, name: 'Private picks', privacy: 'private' })
  await client.act('like', { id: work })
  await client.act('comment', { id: work, text: 'An amazing study.' })
  let state = (await artist.act('open')).state
  assert.ok(!state.boards.some((b) => b.name === 'Private picks'))
  assert.ok(state.posts.find((p) => p.id === work).comments.some((c) => c.author === client.id))
  await artist.act('visibility', { id: work, privacy: 'public' })
  assert.equal(await demo.media(publicImage), 200)
  assert.ok((await demo.html('/share/profile/' + artist.handle)).includes('A study'))
  assert.ok((await demo.html('/share/post/' + work)).includes('A study'))
  await artist.act('visibility', { id: work, privacy: 'private' })
  assert.equal(await client.media(img), 404)
  assert.equal(await demo.media(publicImage), 404)
  assert.ok(!(await demo.html('/share/post/' + work)).includes('A study'))
  await client.act('like', { id: work }, false)
  await client.act('visibility', { id: work, privacy: 'public' }, false)
  await artist.act('send', { user: client.id, text: 'Private image', image: img })
  assert.equal(await client.media(img), 200)
  assert.equal(await other.media(img), 404)
  assert.ok(!(await other.act('open')).state.messages.length)
  const ref = await client.upload()
  const consult = (
    await client.act('project.consult', {
      artist: artist.id,
      image: ref,
      title: 'Iris',
      placement: 'Arm',
      description: 'Floral custom design',
    })
  ).result.id
  assert.equal(await artist.media(ref), 200)
  assert.equal(await other.media(ref), 404)
  await artist.act('project.accept', { id: consult, estimated: 5, price: 900, deposit: 100 })
  await client.act('project.pay', { id: consult, amount: 100, purpose: 'deposit', checkout: 'test' })
  await client.act('project.pay', { id: consult, amount: 100, purpose: 'deposit', checkout: 'test' }, false)
  const design = await artist.upload()
  const flash = (
    await artist.act('create', {
      ...post,
      privacy: 'public',
      kind: 'flash',
      image: design,
      limit: 1,
      size: '5 inches',
      price: 600,
      deposit: 100,
    })
  ).result.id
  const claim = { post: flash, price: 600, amount: 100, checkout: 'test' }
  assert.equal(await client.media(design), 404)
  await approvePost(origin, flash)
  assert.equal(await client.media(design), 200)
  await client.act('project.claim', { ...claim, amount: 10 }, false)
  const collectors = [client, other]
  const race = await Promise.allSettled(collectors.map((b) => b.act('project.claim', claim)))
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  const winner = race.findIndex((r) => r.status === 'fulfilled')
  assert.match(race[1 - winner].reason.message, /sold out/)
  const buyer = collectors[winner],
    loser = collectors[1 - winner]
  const { id } = race[winner].value.result
  await loser.act('project.pay', { id, amount: 500, purpose: 'balance', checkout: 'test' }, false)
  const start = new Date(Date.now() + 86400000).toISOString()
  await buyer.act('project.book', { id, start, minutes: 120 })
  const paid = await buyer.act('project.purchase', { id, minutes: 120, amount: 360, checkout: 'test' })
  const appointment = paid.state.projects.find((p) => p.id === id).appointments[0].id
  const privatePhoto = await artist.upload()
  await artist.act('project.note', { id, note: 'Private artist information' })
  await artist.act('project.material', { id, kind: 'revision', image: privatePhoto, private: true })
  assert.equal(await buyer.media(privatePhoto), 404)
  assert.equal(await buyer.media(privatePhoto.replace('/api/media/', '/api/public-image/')), 404)
  assert.ok(!JSON.stringify((await buyer.act('open')).state).includes('Private artist information'))
  assert.ok(!JSON.stringify((await loser.act('open')).state).includes(id))
  await artist.act('project.session', { id, appointment, minutes: 120, used: 120 })
  await artist.act('project.complete', { id })
  await buyer.act('project.pay', { id, purpose: 'balance', amount: 140, checkout: 'test' })
  const realId = buyer.id
  const accountDemo = await buyer.act('demo', { role: 'artist' })
  assert.equal(accountDemo.state.me, 'artist')
  assert.ok(!accountDemo.state.users.some((u) => u.id === realId))
  assert.equal(await buyer.media(design), 404)
  const fresh = await browser()
  await fresh.act('login', { ...credentials(buyer.handle), password: crypto.randomUUID() }, false)
  const loggedIn = await fresh.act('login', credentials(buyer.handle))
  assert.equal(loggedIn.state.me, realId)
  const completed = loggedIn.state.projects.find((p) => p.id === id)
  assert.equal(completed.status, 'completed')
  assert.equal(completed.paid, 600)
  assert.equal(completed.balance, 0)
  assert.deepEqual(
    completed.ledger.map((e) => e.kind),
    ['deposit', 'purchase', 'session', 'completion', 'payment'],
  )
  assert.equal(await fresh.media(design), 200)
  console.log(
    'PASS: three registered accounts, fresh login, demo isolation, media ACLs, consultation, concurrent exclusive claim, deposit, scheduling, session, ledger, completion and settlement.',
  )
} finally {
  await Promise.all(clients.map((c) => c.dispose()))
}
