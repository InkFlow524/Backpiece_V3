import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actCommunity, communityMediaVisible, guardCommunityPost, seedCommunity, viewCommunity,
} from '../lib/community.mjs'
import { annualRecap, tattooJourney } from '../lib/community/journey.mjs'
import { actBusiness } from '../lib/business.mjs'
import { actPrivacy, requestDeletion } from '../lib/privacy/controls.mjs'
import { publicProjection, protectView } from '../lib/privacy.mjs'
import { catalog, seedSocial } from '../lib/seed.mjs'
import { seedProjects, viewProjects } from '../lib/projects.mjs'
import { viewSocial } from '../lib/social.mjs'

function fixture() {
  const s = seedSocial({ portrait: [], studio: [], work: [], flash: [] })
  s.posts = []
  s.boards = []
  s.studios = [{ id: 'studio', members: [], invitations: [], activity: [] }]
  s.notifications = []
  const upload = (id, owner = 'artist', purpose = 'image') => {
    const src = `/api/media/${id}`
    s.uploads.push({ id, owner, src, purpose, publicApproved: purpose === 'receipt' ? undefined : true })
    return src
  }
  const frame = (id, kind, author = 'artist', draft = false) => ({
    id, kind, author, image: upload(id, author), private: draft, created: '2025-04-01T18:00:00Z', note: 'Do not publish',
  })
  const p = {
    id: 'project-secret', title: 'Confidential intake', artist: 'artist', collector: 'collector',
    status: 'active', price: 34001, style: 'Blackwork', created: '2025-03-01T18:00:00Z',
    materials: [frame('design', 'revision'), frame('draft', 'progress', 'artist', true),
      frame('inspiration', 'reference'), frame('settled', 'healed', 'collector'), frame('other', 'work', 'artist2')],
    sessions: [{ id: 'session', minutes: 90, image: upload('lines'), created: '2025-05-01T18:00:00Z', note: 'Bank details' }],
    notes: [{ note: 'Never public' }], rate: 180, deposit: 0, ledger: [{ kind: 'payment', amount: 40000 }], timeline: [],
  }
  s.projects = [p]
  const user = (id) => s.users.find((u) => u.id === id)
  const view = (id) => viewCommunity(s, user(id)).community
  const data = (id) => protectView(s, user(id), {
    ...viewSocial(s, user(id)), ...viewProjects(s, user(id)), community: view(id), studios: s.studios,
  })
  const act = (id, action, fields = {}) => actCommunity(s, user(id), {
    id: p.id, ...fields, type: 'community.' + action,
  })
  const privacy = (id, action, fields, admin = false) => actPrivacy(s, user(id), {
    ...fields, type: 'privacy.' + action,
  }, { admin }, () => data(id))
  const propose = (fields) => act('artist', 'propose', {
    title: 'A river', frames: ['session', 'design'], consent: true, ...fields,
  })
  const publish = () => act('collector', 'approve', { ...propose(), consent: true }).id
  return { s, user, upload, frame, p, view, data, act, privacy, propose, publish }
}

test('only project parties can release owned, shared images with explicit matching approval', () => {
  const { s, p, view, act, propose, upload } = fixture()
  p.materials.push({ id: 'receipt', kind: 'work', author: 'artist', private: false, created: p.created, image: upload('expense', 'artist', 'receipt') })
  const before = structuredClone(s)
  for (const frames of [[], ['draft'], ['inspiration'], ['settled'], ['other'], ['receipt'], ['design', 'design'], ['/api/media/lines']])
    assert.throws(() => propose({ frames }))
  for (const who of ['studio', 'artist2', 'collector2', 'collector'])
    assert.throws(() => act(who, 'propose', { frames: ['design'], consent: true, title: 'Not mine' }))
  assert.throws(() => propose({ consent: 'yes' }))
  assert.deepEqual(s, before)
  const { revision } = propose()
  assert.deepEqual(view('collector').controls[0].pending.frames.map((f) => f.kind), ['revision', 'progress'])
  assert.deepEqual(view('studio').controls, [])
  assert.deepEqual(view('studio').stories, [])
  for (const who of ['artist', 'collector2', 'artist2', 'studio'])
    assert.throws(() => act(who, 'approve', { consent: true, revision }))
  assert.throws(() => act('collector', 'approve', { revision }))
  assert.throws(() => act('collector', 'approve', { consent: true, revision: 'old' }))
  assert.throws(() => propose())
  act('collector', 'approve', { consent: true, revision, title: p.title, frames: ['draft'] })
  const publicView = view('studio')
  const [story] = publicView.stories
  assert.equal(story.title, 'A river')
  assert.deepEqual(story.frames, [{ image: '/api/media/design', kind: 'revision' }, { image: '/api/media/lines', kind: 'progress' }])
  assert.doesNotMatch(JSON.stringify(publicView), /project-secret|Confidential|Do not publish|draft|Bank details|34001|Never public|40000|collector|inspiration|expense|settled/)
  assert.ok(communityMediaVisible({ community: publicView }, '/api/media/lines'))
  assert.ok(!communityMediaVisible({ community: publicView }, '/api/media/draft'))
  assert.ok(!communityMediaVisible({ community: publicView }, '/api/media/settled'))
  assert.equal(publicProjection(s).posts.length, 0)
})

test('a collector can propose a healed update; followers see only released revisions and can unfollow', () => {
  const { view, act, publish } = fixture()
  const story = publish()
  const who = 'artist2'
  const current = () => view(who).stories[0]
  const previous = current().revision
  assert.throws(() => act('artist', 'follow', { story, follow: true }))
  act(who, 'follow', { story, follow: true })
  assert.ok(current().following && !current().unread)
  const update = { frames: ['design', 'session', 'settled'], consent: true, title: 'Healed', revision: previous }
  const { revision } = act('collector', 'propose', update)
  assert.equal(current().title, 'A river')
  assert.ok(!communityMediaVisible({ community: view(who) }, '/api/media/settled'))
  assert.throws(() => act('collector', 'approve', { consent: true, revision }))
  act('artist', 'approve', { consent: true, revision })
  assert.equal(current().frames.length, 3)
  assert.equal(current().title, 'Healed')
  assert.ok(current().unread)
  assert.throws(() => act(who, 'seen', { story, revision: previous }))
  act(who, 'seen', { story, revision })
  assert.ok(!current().unread)
  act(who, 'follow', { story, follow: false })
  assert.ok(!current().following)
  assert.throws(() => act('collector', 'propose', update))
})

test('decline, cancellation and either party revoking invalidate future reads, stale decisions and follows', () => {
  for (const participant of ['collector', 'artist']) {
    const { s, act, view, propose, publish } = fixture()
    const first = propose()
    act(participant, 'decline', first)
    const story = publish()
    const { revision } = view('artist').stories[0]
    const change = propose({ revision, title: 'Late change' })
    assert.throws(() => act('collector', 'approve', { ...first, consent: true }))
    assert.throws(() => act('studio', 'revoke', { story }))
    act(participant, 'revoke', { story })
    assert.throws(() => act('collector', 'approve', { ...change, consent: true }))
    assert.throws(() => act('artist2', 'follow', { story, follow: true }))
    assert.ok(!communityMediaVisible({ community: view('artist2') }, '/api/media/lines'))
    assert.deepEqual(s.showcases, [])
  }
})

test('source changes, private reuse, project closure and deletion fail closed at approval and read time', () => {
  const { p, s, user, act, view, propose, upload } = fixture()
  const draft = propose()
  const original = p.sessions[0].image
  p.sessions[0].image = upload('changed')
  assert.throws(() => act('collector', 'approve', { ...draft, consent: true }))
  p.sessions[0].image = original
  act('collector', 'approve', { ...draft, consent: true })
  const count = () => view('studio').stories.length
  p.status = 'cancelled'
  assert.equal(count(), 0)
  p.status = 'completed'
  p.materials.push({ ...p.materials[0], private: true })
  assert.equal(count(), 0)
  p.materials.pop()
  s.projects.push({ ...p, id: 'separate-project' })
  assert.equal(count(), 0)
  s.projects.pop()
  assert.equal(count(), 1)
  requestDeletion(s, user('collector'), false)
  assert.equal(count(), 0)
  assert.equal(s.showcases.length, 0)
})

test('blocking either participant or a follower and withdrawing a source remove access, not just UI', () => {
  for (const owner of ['artist', 'collector']) {
    const { view, act, publish, privacy } = fixture()
    const story = publish()
    act('artist2', 'follow', { story, follow: true })
    privacy(owner, 'block', { user: 'artist2' })
    assert.equal(view('artist2').stories.length, 0)
    assert.throws(() => act('artist2', 'follow', { story, follow: true }))
    privacy(owner, 'unblock', { user: 'artist2' })
    assert.equal(view('artist2').stories[0].following, false)
    privacy('artist', 'block', { user: 'collector' })
    privacy('artist', 'unblock', { user: 'collector' })
    assert.equal(view('studio').stories.length, 0)
  }
  const { view, publish, privacy } = fixture()
  publish()
  privacy('artist', 'withdraw', { id: 'lines' })
  assert.equal(view('collector').stories.length, 0)
  assert.ok(!communityMediaVisible({ community: view('studio') }, '/api/media/lines'))
})

test('story reports require viewer access; moderation hides the reported story and images', () => {
  const { s, view, publish, privacy } = fixture()
  const target = publish()
  const report = { target, kind: 'story', reason: 'Please review' }
  privacy('artist2', 'report', report)
  const decision = { id: s.reports[0].id, status: 'hidden' }
  assert.throws(() => privacy('studio', 'moderate', decision))
  privacy('studio', 'moderate', decision, true)
  assert.equal(view('artist2').stories.length, 0)
  assert.throws(() => privacy('collector2', 'report', report))
  assert.ok(!communityMediaVisible({ community: view('artist2') }, '/api/media/design'))
})

test('legacy publication routes cannot bypass release through sequence, profile, visibility or challenge', () => {
  const { s, view, user, upload } = fixture()
  const image = '/api/media/lines'
  const original = upload('standalone')
  const artist = user('artist')
  const guard = (a) => guardCommunityPost(s, artist, a)
  guard({ type: 'create', image: original })
  assert.throws(() => guard({ type: 'create', image }))
  assert.throws(() => guard({ type: 'create', image: original, sequence: [image] }))
  assert.throws(() => guard({ type: 'editProfile', cover: image }))
  assert.throws(() => guard({ type: 'editProfile', avatar: image }))
  s.posts.push({ id: 'legacy', image, privacy: 'public', author: artist.id, kind: 'work' })
  guard({ type: 'visibility', id: 'legacy', privacy: 'private' })
  assert.throws(() => guard({ type: 'visibility', id: 'legacy', privacy: 'followers' }))
  assert.ok(!view('artist').work.includes('legacy'))
  assert.ok(!publicProjection(s).posts.length)
})

test('challenges validate ownership, theme, round and visibility; one reversible entry per member', () => {
  const { s, view, act, privacy, upload } = fixture()
  const current = () => view('studio').challenges[0]
  const { id: round, kind } = current()
  const post = { id: 'art', image: upload('work'), privacy: 'public', author: 'artist', kind: 'flash' }
  s.posts.push(post)
  const enter = (actor = 'artist', fields = {}) => act(actor, 'enter', { round, post: post.id, consent: true, ...fields })
  assert.throws(() => enter())
  post.kind = kind
  assert.throws(() => enter('artist2'))
  assert.throws(() => enter('artist', { round: '1998-01' }))
  assert.throws(() => enter('artist', { consent: false }))
  for (const visibility of ['followers', 'private']) {
    post.privacy = visibility
    assert.throws(() => enter())
  }
  post.privacy = 'public'
  enter()
  assert.throws(() => enter())
  assert.deepEqual(current().entries, ['art'])
  privacy('collector', 'block', { user: 'artist' })
  assert.deepEqual(view('collector').challenges[0].entries, [])
  post.privacy = 'followers'
  assert.equal(current().entries.length, 0)
  const mine = view('artist').challenges[0].mine
  assert.equal(mine.post, null)
  assert.throws(() => act('studio', 'withdraw', mine))
  act('artist', 'withdraw', mine)
  assert.equal(s.communityEntries.length, 0)
})

test('artist and collector milestones default to private, require evidence and disclose only chosen labels', () => {
  const { s, p, view, act, privacy } = fixture()
  p.status = 'completed'
  p.aftercare = [{ note: 'Keep covered' }]
  p.sessions.push({ id: 'two', created: p.created }, { id: 'three', created: p.created })
  assert.ok(view('artist').milestones.find((m) => m.id === 'care').earned)
  assert.ok(view('collector').milestones.find((m) => m.id === 'series').earned)
  assert.deepEqual(view('studio').profiles, [])
  assert.throws(() => act('artist', 'display', { badges: ['return'] }))
  assert.throws(() => act('collector', 'display', { badges: ['care'] }))
  assert.throws(() => act('artist', 'display', { badges: ['care', 'series', 'first', 'healed'] }))
  act('artist', 'display', { badges: ['care'], user: 'collector' })
  assert.deepEqual(view('studio').profiles, [{ id: 'artist', badges: [{ id: 'care', name: 'Beyond the chair' }] }])
  privacy('collector2', 'block', { user: 'artist' })
  assert.deepEqual(view('collector2').profiles, [])
  act('artist', 'display', { badges: [] })
  assert.deepEqual(view('studio').profiles, [])
  s.projects.push({ ...p, id: 'another' })
  assert.ok(view('artist').milestones.find((m) => m.id === 'return').earned)
})

test('studio milestones require visible accepted members, not invitations or calendar grants', () => {
  const { s, user, act, view, privacy } = fixture()
  const change = (who, action, artist, kind) => actBusiness(s, user(who), {
    type: 'business.studio.' + action, studio: 'studio', artist, kind, scheduling: false,
  })
  const display = () => act('studio', 'display', { badges: ['home', 'host'] })
  change('studio', 'invite', 'artist', 'guest')
  change('studio', 'invite', 'artist2', 'resident')
  assert.throws(display, /earned/)
  change('artist', 'accept', 'artist')
  change('artist2', 'accept', 'artist2')
  assert.deepEqual(view('collector').profiles, [])
  display()
  const titles = () => view('collector').profiles.flatMap(profile => profile.badges.map(badge => badge.name))
  assert.deepEqual(titles(), ['House artists', 'Guest host'])
  requestDeletion(s, user('artist'), false)
  assert.deepEqual(titles(), ['House artists'])
  assert.throws(display, /earned/)
  privacy('studio', 'block', { user: 'artist2' })
  assert.deepEqual(titles(), [])
})

test('withdrawing a collector photo removes related public milestones and an approved showcase together', () => {
  const { p, act, view, privacy } = fixture()
  p.status = 'completed'
  p.aftercare = [{ note: 'Private instructions' }]
  act('artist', 'display', { badges: ['care', 'healed', 'first'] })
  act('collector', 'display', { badges: ['healed'] })
  const draft = act('collector', 'propose', { title: 'Healed', frames: ['settled'], consent: true })
  assert.deepEqual(view('studio').stories, [])
  act('artist', 'approve', { ...draft, consent: true })
  assert.ok(communityMediaVisible({ community: view('studio') }, '/api/media/settled'))
  privacy('collector', 'withdraw', { id: 'settled' })
  const after = view('studio')
  assert.deepEqual(after.stories, [])
  assert.deepEqual(after.profiles, [{ id: 'artist', badges: [{ id: 'first', name: 'Final pass' }] }])
  assert.throws(() => act('artist', 'display', { badges: ['care'] }), /earned/)
  assert.throws(() => act('collector', 'display', { badges: ['healed'] }), /earned/)
  assert.doesNotMatch(JSON.stringify(after), /Private instructions|settled|project-secret/)
})

test('private visual journey groups actual event years, excludes private materials and deduplicates session photos', () => {
  const { p, data, user, privacy } = fixture()
  p.status = 'completed'
  p.timeline.push({ title: 'Project completed', created: '2026-01-05T18:00:00Z' })
  const events = tattooJourney(data('collector'), user('collector'))
  assert.equal(annualRecap(events, 2026).completed, 1)
  const year = annualRecap(events, 2025)
  assert.equal(year.sessions, 1)
  assert.equal(year.completed, 0)
  assert.equal(year.healed, 1)
  assert.deepEqual(year.styles, ['Blackwork'])
  assert.equal(events.filter((e) => e.image === '/api/media/lines').length, 1)
  assert.doesNotMatch(JSON.stringify(events), /draft|inspiration|Bank details|Never public/)
  privacy('artist', 'block', { user: 'collector' })
  assert.deepEqual(tattooJourney(data('collector'), user('collector')), [])
})

test('explicit demo seeding preserves the catalog and does not invent releases on legacy or fresh networks', async () => {
  const s = seedSocial(await catalog())
  seedProjects(s)
  const artist = s.users.find((u) => u.id === 'artist')
  const before = structuredClone(s)
  assert.equal(viewCommunity(s, artist).community.stories.length, 0)
  assert.deepEqual(s, before)
  seedCommunity(s)
  const story = viewCommunity(s, artist).community.stories[0]
  assert.deepEqual(story.frames.map((v) => v.kind), ['revision', 'progress', 'progress'])
  assert.deepEqual(s.posts, before.posts)
  assert.deepEqual(s.notifications, before.notifications)
  const live = { users: [artist], posts: [], projects: [], uploads: [] }
  const clean = viewCommunity(live, artist).community
  assert.deepEqual(clean.stories, [])
  assert.deepEqual(clean.challenges[0].entries, [])
  assert.doesNotMatch(JSON.stringify(clean), /undertow/i)
})
