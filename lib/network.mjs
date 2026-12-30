import {
  actBusiness,
  viewBusiness,
  seedBusiness,
  registerBusiness,
  markRemindersRead,
  reminderNotifications,
} from './business.mjs'
import { actProjects, viewProjects, seedProjects } from './projects.mjs'
import { actSocial, viewSocial, newUser } from './social.mjs'
import { catalog, seedSocial } from './seed.mjs'
import { actScheduling, viewScheduling } from './scheduling.mjs'
import { actFinance, viewFinance, migrateFinance } from './finance.mjs'
import { actCommercial, viewCommercial } from './finance/invoices.mjs'
import { actAssistant, viewAssistant } from './assistant.mjs'
import { actStripe, viewStripe, guardStripe } from './stripe.mjs'
import {
  actCommunity,
  viewCommunity,
  seedCommunity,
  communityMediaVisible,
  guardCommunityPost,
} from './community.mjs'

export async function seed({ demo = true } = {}) {
  if (!demo) {
    const s = {
      users: [],
      posts: [],
      boards: [],
      projects: [],
      uploads: [],
      messages: [],
      notifications: [],
    }
    seedBusiness(s)
    migrateFinance(s)
    return s
  }
  const art = await catalog()
  const s = seedSocial(art)
  seedProjects(s)
  seedBusiness(s)
  for (const [i, studio] of s.studios.entries()) {
    studio.image = art.studio[i]?.src || ''
    if (i === 2) {
      studio.members.push({
        artist: 'artist6',
        kind: 'resident',
        scheduling: false,
      })
      studio.hours = 'Wednesday – Sunday · noon to 7 pm'
    }
  }
  // Exercise the same authorization, quote, deposit and scheduling paths as live work.
  const artist = s.users.find((u) => u.id === 'artist')
  const client = s.users.find((u) => u.id === 'collector3')
  const { id } = actProjects(s, client, {
    type: 'project.consult',
    title: 'Mountain pass',
    artist: artist.id,
    placement: 'Calf',
    style: 'Japanese',
    size: '8 in',
    description: 'Clouds and a red sun over a mountain ridge. Leave room for a future ankle piece.',
  })
  actProjects(s, artist, {
    type: 'project.accept',
    id,
    price: 1200,
    estimated: 6,
    deposit: 200,
  })
  actProjects(s, client, {
    type: 'project.pay',
    id,
    purpose: 'deposit',
    amount: 200,
    checkout: 'test',
  })
  const localDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    dateStyle: 'short',
  }).format(new Date())
  const next = new Date(`${localDay}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  next.setUTCHours(16, 0, 0, 0)
  actProjects(s, client, {
    type: 'project.book',
    id,
    start: next.toISOString(),
    minutes: 90,
    note: 'Design review and first lines',
  })
  s.projects.find((p) => p.id === id).image = '/art/red-sun.webp'
  migrateFinance(s)
  seedCommunity(s)
  return s
}

export function register(s, a) {
  const user = newUser(a)
  if (s.users.some((u) => u.handle === user.handle)) throw Error('That handle is taken.')
  s.users.unshift(user)
  registerBusiness(s, user)
  return user
}
export function view(s, me, ctx) {
  const data = {
    ...viewSocial(s, me),
    ...viewProjects(s, me),
    ...viewBusiness(s, me),
    ...viewFinance(s, me),
    ...viewCommercial(s, me),
    ...viewScheduling(s, me),
    ...viewStripe(s, me, ctx),
    ...viewAssistant(s, me),
    ...viewCommunity(s, me),
    me: me.id,
  }
  data.notifications = [...reminderNotifications(s, me), ...data.notifications].sort((a, b) =>
    b.created.localeCompare(a.created),
  )
  return data
}
export function mutate(s, me, a, ctx) {
  if (a.type.startsWith('stripe.')) return actStripe(s, me, a, ctx)
  guardStripe(s, me, a)
  if (a.type.startsWith('schedule.')) return actScheduling(s, me, a)
  if (a.type.startsWith('commercial.')) return actCommercial(s, me, a)
  if (a.type.startsWith('finance.')) return actFinance(s, me, a)
  if (a.type === 'assistant.ask') return actAssistant(s, me, a)
  if (a.type.startsWith('community.')) return actCommunity(s, me, a, ctx)
  if (a.type.startsWith('project.')) return actProjects(s, me, a, ctx)
  if (a.type.startsWith('business.')) return actBusiness(s, me, a)
  if (['create', 'visibility', 'editProfile'].includes(a.type)) guardCommunityPost(s, me, a)
  if (a.type === 'notifyRead' && (!a.route || a.route === 'workspace/reminders')) markRemindersRead(s, me)
  const result = actSocial(s, me, a, { demo: ctx.demo })
  if (a.type === 'editProfile' && me.role === 'studio') {
    const { name, location, bio } = me
    Object.assign(
      s.studios.find((st) => st.id === me.id),
      { name, location, bio },
    )
  }
  return result
}

// Only typed image references in this viewer's projection count, never arbitrary
// copy (e.g. pasting another member's private media URL into a biography).
export function mediaVisible(data, src) {
  return (
    communityMediaVisible(data, src) ||
    data.users.some((u) => u.avatar === src || u.cover === src) ||
    data.posts.some((p) => p.image === src || p.sequence?.includes(src)) ||
    data.studios.some((st) => st.image === src) ||
    data.messages.some((m) => m.image === src) ||
    data.projects.some(
      (p) =>
        p.image === src ||
        p.materials.some((m) => m.image === src) ||
        p.sessions.some((t) => t.image === src),
    )
  )
}
