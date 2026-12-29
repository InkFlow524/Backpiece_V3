import { checkImage, message, notify, now, uid as uuid, text } from './common.mjs'

function requireThat(condition, error) {
  if (!condition) throw new Error(error)
}

const byId = (list, id) => list.find((item) => item.id === id)

export function registerBusiness(s, user) {
  if (user.role !== 'studio' || byId(s.studios, user.id)) return
  s.studios.push({
    id: user.id,
    name: user.name,
    location: user.location,
    bio: user.bio,
    hours: '',
    address: '',
    image: '',
    members: [],
    invitations: [],
    activity: [],
  })
}

function logActivity(studio, detail) {
  studio.activity.unshift({ id: uuid(), detail, created: now() })
  studio.activity.length = Math.min(studio.activity.length, 100)
}

export function seedBusiness(s) {
  s.studios = []
  s.waitlist = []
  s.clientNotes = []
  s.reminders = []
  s.assistantHistory = []
  for (const user of s.users) registerBusiness(s, user)
  for (const [id, artist, kind, scheduling] of [
    ['studio', 'artist', 'resident', true],
    ['studio', 'artist4', 'resident', false],
    ['studio', 'artist3', 'guest', false],
    ['studio2', 'artist2', 'resident', false],
    ['studio2', 'artist7', 'guest', false],
  ]) {
    const studio = byId(s.studios, id)
    const person = byId(s.users, artist)
    if (!studio || !person) continue
    studio.hours = 'Tuesday – Saturday · 11 am – 6 pm, by appointment'
    studio.members.push({ artist, kind, scheduling })
    logActivity(studio, `${person.name} joined as a ${kind} artist.`)
  }
}

// A roster listing alone never grants a studio access to a calendar.
export function canManageAppointments(s, me, artistId) {
  if (me.role === 'artist') return me.id === artistId
  return (
    me.role === 'studio' &&
    !!byId(s.studios, me.id)?.members.some((m) => m.artist === artistId && m.scheduling === true)
  )
}

function studioView(s, me, studio) {
  const { id, image, hours, address } = studio
  const { name, location, bio } = byId(s.users, id)
  const owner = me.id === id
  return {
    id,
    name,
    location,
    bio,
    image,
    hours,
    address,
    members: studio.members.map(({ artist, kind, scheduling }) => ({
      artist,
      kind,
      ...(owner || artist === me.id ? { scheduling } : {}),
    })),
    invitations: studio.invitations.filter((i) => owner || i.artist === me.id),
    activity: owner ? studio.activity : [],
  }
}

function studioAction(s, me, a) {
  const studio = byId(s.studios, a.studio)
  requireThat(studio, 'Studio not found.')
  const owner = me.role === 'studio' && me.id === studio.id
  if (a.type === 'business.studio.edit') {
    requireThat(owner, 'Only the owner can edit this page.')
    const fields = {
      name: text(a.name, 60),
      bio: text(a.bio, 500, true),
      location: text(a.location, 80, true),
      address: text(a.address, 180, true),
      hours: text(a.hours, 200, true),
      image: a.image === studio.image ? studio.image : checkImage(s, me, a.image),
    }
    Object.assign(studio, fields)
    Object.assign(me, { name: fields.name, bio: fields.bio, location: fields.location })
    logActivity(studio, 'Studio information updated.')
    return { message: 'Studio page updated.' }
  }
  const artist = byId(s.users, a.artist)
  requireThat(artist?.role === 'artist', 'Choose an artist.')
  const self = me.id === artist.id
  const member = studio.members.find((m) => m.artist === artist.id)
  const invitation = studio.invitations.find((i) => i.artist === artist.id)
  const route = `studio/${studio.id}`
  switch (a.type) {
    case 'business.studio.invite':
      requireThat(owner, 'Only the owner can invite artists.')
      requireThat(!member && !invitation, 'Artist already listed or invited.')
      requireThat(['resident', 'guest'].includes(a.kind), 'Choose an artist role.')
      studio.invitations.push({ artist: artist.id, kind: a.kind })
      logActivity(studio, `Invited ${artist.name} as a ${a.kind} artist.`)
      notify(s, artist.id, `${studio.name} invited you to join as a ${a.kind} artist.`, route)
      return { message: 'Invitation sent.' }
    case 'business.studio.accept':
    case 'business.studio.decline': {
      const accept = a.type === 'business.studio.accept'
      requireThat(invitation && (self || (!accept && owner)), 'Invitation unavailable.')
      studio.invitations.splice(studio.invitations.indexOf(invitation), 1)
      if (accept) {
        studio.members.push({ ...invitation, scheduling: a.scheduling === true })
        logActivity(studio, `${artist.name} joined as a ${invitation.kind} artist.`)
        notify(s, studio.id, `${artist.name} joined your studio.`, route)
      } else {
        logActivity(studio, `Invitation for ${artist.name} ${owner ? 'withdrawn' : 'declined'}.`)
      }
      return {
        message: accept ? `Joined ${studio.name}.` : owner ? 'Invitation withdrawn.' : 'Invitation declined.',
      }
    }
    case 'business.studio.permission':
      requireThat(self && member, 'Only the artist can change calendar access.')
      member.scheduling = a.scheduling === true
      logActivity(studio, `${artist.name} ${member.scheduling ? 'granted' : 'revoked'} appointment access.`)
      return { message: 'Calendar access updated.' }
    case 'business.studio.remove':
      requireThat(member && (self || owner), 'Only the owner or artist can remove this listing.')
      studio.members.splice(studio.members.indexOf(member), 1)
      logActivity(studio, `${artist.name} left the studio.`)
      notify(s, self ? studio.id : artist.id, `${artist.name} is no longer listed at ${studio.name}.`, route)
      return { message: self ? 'You left the studio.' : 'Artist removed.' }
    default:
      throw new Error('Unknown studio action.')
  }
}

export function reminderNotifications(s, me) {
  const today = now()
  return s.reminders
    .filter((r) => r.owner === me.id && r.due <= today)
    .map((r) => ({
      id: r.id,
      to: r.owner,
      text: `Reminder: ${r.text}`,
      created: r.due,
      route: 'workspace/reminders',
      read: !!r.read,
    }))
}

export function markRemindersRead(s, me, id) {
  const today = now()
  for (const r of s.reminders) {
    if (r.owner === me.id && r.due <= today && (!id || r.id === id)) r.read = true
  }
}

function clientAction(s, me, a) {
  requireThat(me.role === 'artist', 'Only artists can manage clients.')
  if (a.type === 'business.remind') {
    const due = new Date(a.due)
    requireThat(typeof a.due === 'string' && Number.isFinite(+due), 'Choose a valid reminder time.')
    const reminder = { id: uuid(), owner: me.id, text: text(a.text, 240), due: due.toISOString() }
    s.reminders.push(reminder)
    return { id: reminder.id, message: 'Private reminder saved.' }
  }
  if (a.type === 'business.dismiss' || a.type === 'business.unlist') {
    const list = a.type === 'business.dismiss' ? s.reminders : s.waitlist
    const index = list.findIndex((r) => r.id === a.id && r.owner === me.id)
    requireThat(index >= 0, 'This entry is no longer available.')
    list.splice(index, 1)
    return { message: a.type === 'business.dismiss' ? 'Reminder completed.' : 'Removed from waitlist.' }
  }
  const client = byId(s.users, a.client)
  requireThat(client?.role === 'collector', 'Choose a collector.')
  const match = (entry) => entry.owner === me.id && entry.client === client.id
  if (a.type === 'business.waitlist') {
    requireThat(!s.waitlist.some(match), 'This client is already on your waitlist.')
    s.waitlist.push({ id: uuid(), owner: me.id, client: client.id, created: now(), text: text(a.text, 400, true) })
    return { message: 'Client added to your waitlist.' }
  }
  if (a.type === 'business.note') {
    const note = text(a.text, 2000, true)
    s.clientNotes = s.clientNotes.filter((item) => !match(item))
    if (note) s.clientNotes.push({ owner: me.id, client: client.id, text: note, updated: now() })
    return { message: 'Private client notes saved.' }
  }
  throw new Error('Unknown client action.')
}

const day = 86400000
const usd = (n) => `$${n.toLocaleString('en-US')}`

function appointments(projects) {
  return projects
    .flatMap((p) =>
      p.appointments
        .filter((a) => a.status === 'scheduled')
        .map(({ id, start, minutes }) => ({
          id,
          start,
          minutes,
          project: p.id,
          artist: p.artist,
          client: p.collector,
        })),
    )
    .sort((a, b) => a.start.localeCompare(b.start))
}

function artistReport(s, me) {
  const projects = s.projects.filter((p) => p.artist === me.id)
  const mine = (item) => item.owner === me.id
  const waitlist = s.waitlist.filter(mine)
  const notes = s.clientNotes.filter(mine)
  const clients = new Map()
  const notesByClient = new Map(notes.map((n) => [n.client, n.text]))
  const payments = []
  const inactive = []
  for (const id of new Set([
    ...projects.map((p) => p.collector),
    ...waitlist.map((w) => w.client),
    ...notesByClient.keys(),
  ])) {
    clients.set(id, {
      id,
      note: notesByClient.get(id) || '',
      balance: 0,
      prepaid: 0,
      depositDue: 0,
      sessions: 0,
      projects: [],
    })
  }
  for (const p of projects) {
    const client = clients.get(p.collector)
    client.projects.push(p.id)
    client.sessions += p.sessions.length
    client.prepaid += p.balance
    if (['accepted', 'active', 'completed'].includes(p.status)) client.balance += Math.max(0, p.price - p.paid)
    if (p.status === 'accepted') client.depositDue += p.deposit
    for (const { id, kind, amount, created } of p.ledger) {
      if (amount) payments.push({ id, kind, amount, created, project: p.id, client: p.collector })
    }
    const last = p.sessions.at(-1)?.created || p.created
    const days = Math.floor((Date.now() - Date.parse(last)) / day)
    if (p.status === 'active' && days >= 60) inactive.push({ project: p.id, days })
  }
  return {
    clients: [...clients.values()],
    bookings: appointments(projects),
    inactive,
    payments: payments.sort((a, b) => b.created.localeCompare(a.created)),
    waitlist,
    reminders: s.reminders.filter(mine).sort((a, b) => a.due.localeCompare(b.due)),
    history: s.assistantHistory.filter(mine),
  }
}

export function viewBusiness(s, me) {
  const studios = s.studios.map((studio) => studioView(s, me, studio))
  if (me.role === 'artist') return { studios, business: artistReport(s, me) }
  if (me.role === 'studio') {
    const allowed = s.projects.filter((p) => p.status === 'active' && canManageAppointments(s, me, p.artist))
    return {
      studios,
      business: {
        bookings: appointments(allowed),
        bookable: allowed.map(({ id, artist, collector }) => ({ id, artist, client: collector })),
      },
    }
  }
  return { studios }
}

// Calendar days are in the browser's zone, even across daylight-saving changes.
function calendar(timeZone = 'UTC') {
  let dates
  try {
    dates = new Intl.DateTimeFormat('en-CA', { timeZone: text(timeZone, 80), dateStyle: 'short' })
  } catch {
    throw new Error('Choose a valid time zone.')
  }
  const date = (value) => dates.format(new Date(value))
  const today = date(Date.now())
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + day).toISOString().slice(0, 10)
  const stamp = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
  return { date, today, tomorrow, stamp: (value) => stamp.format(new Date(value)) }
}

function answerQuestion(s, me, a, question) {
  const { bookings, clients, inactive, payments } = artistReport(s, me)
  const { date, today, tomorrow, stamp } = calendar(a.timeZone)
  const name = (id) => byId(s.users, id).name
  const project = (id) => byId(s.projects, id)
  const q = question.toLowerCase()
  if (/remind|booked|appointments?|schedule|tomorrow|today/.test(q)) {
    const next = q.includes('next')
    const target = q.includes('today') ? today : tomorrow
    const when = next ? 'next up' : target === today ? 'today' : 'tomorrow'
    const eligible = bookings.filter(
      (b) => (!a.client || b.client === a.client) && (!/remind/.test(q) || Date.parse(b.start) > Date.now()),
    )
    const slots = next
      ? eligible.filter((b) => Date.parse(b.start) > Date.now()).slice(0, 1)
      : eligible.filter((b) => date(b.start) === target)
    if (!slots.length) return { answer: `No scheduled appointments ${when}${a.client ? ' for this client' : ''}.` }
    if (/remind/.test(q)) {
      const drafts = slots.map((b) => ({
        id: uuid(),
        appointment: b.id,
        project: b.project,
        start: b.start,
        client: b.client,
        status: 'pending',
        text: `Hi ${name(b.client).split(' ')[0]}, a quick reminder about your appointment for ${project(b.project).title} on ${stamp(b.start)}. Please let me know if you need to make any changes. See you soon! — ${me.name}`,
      }))
      return {
        answer: `Review ${drafts.length === 1 ? 'this reminder' : `these ${drafts.length} reminders`} for ${next ? 'your next appointment' : when}. Each message needs your approval.`,
        drafts,
      }
    }
    return {
      answer: `Scheduled ${when}:\n${slots.map((b) => `${stamp(b.start)} · ${name(b.client)} · ${project(b.project).title} (${b.minutes} min)`).join('\n')}`,
    }
  }
  if (/prepaid|hours?|hour bank|time bank/.test(q)) {
    if (!a.client && /this client|all clients/.test(q)) {
      if (!clients.length) return { answer: 'You don’t have any client projects yet.' }
      return {
        answer: `Prepaid time by client:\n${clients.map((c) => `${name(c.id)} · ${Math.floor(c.prepaid / 60)}h ${c.prepaid % 60}m`).join('\n')}\nChoose a client to narrow the result.`,
      }
    }
    const matches = clients.filter((c) => {
      if (a.client) return c.id === a.client
      const user = byId(s.users, c.id)
      return [user.name, user.handle, user.name.split(' ')[0]].some((key) => key && q.includes(key.toLowerCase()))
    })
    if (matches.length !== 1)
      return { answer: 'Choose a client in the selector and ask again to check their prepaid hours.' }
    const c = matches[0]
    return {
      answer: `${name(c.id)} has ${Math.floor(c.prepaid / 60)} prepaid hours and ${c.prepaid % 60} minutes remaining across all projects.`,
    }
  }
  if (/outstanding|owes?|unpaid|balances?/.test(q)) {
    const owing = clients.filter((c) => c.balance > 0)
    return {
      answer: owing.length
        ? `Outstanding balances:\n${owing.map((c) => `${name(c.id)} · ${usd(c.balance)}${c.depositDue ? ` (includes ${usd(c.depositDue)} in deposits due)` : ''}`).join('\n')}`
        : 'No outstanding balances.',
    }
  }
  if (/60|sixty|inactive|stale|dormant/.test(q)) {
    return {
      answer: inactive.length
        ? `No session in 60 days:\n${inactive.map((i) => `${project(i.project).title} · ${name(project(i.project).collector)} · ${i.days} days`).join('\n')}`
        : 'No active projects have gone 60 days without a session.',
    }
  }
  if (/earn|revenue|income|paid|made|make/.test(q)) {
    const net = payments
      .filter((p) => date(p.created).slice(0, 7) === today.slice(0, 7) && Date.parse(p.created) <= Date.now())
      .reduce((sum, p) => sum + p.amount, 0)
    return {
      answer: `${usd(net)} received this month, including deposits, payments and prepaid hours, net of corrections. Based on your project ledger, not profit after expenses.`,
    }
  }
  return {
    answer:
      'I can check bookings, balances, prepaid hours, inactive projects or monthly revenue, and draft appointment reminders. Try one of the suggested questions.',
  }
}

function assistantAction(s, me, a) {
  requireThat(me.role === 'artist', 'The assistant is available to artists.')
  if (a.type === 'business.ask') {
    const question = text(a.question, 400)
    const reply = answerQuestion(s, me, a, question)
    const item = { id: uuid(), owner: me.id, created: now(), question, ...reply }
    s.assistantHistory.unshift(item)
    let count = 0
    s.assistantHistory = s.assistantHistory.filter((r) => r.owner !== me.id || ++count <= 30)
    return { id: item.id }
  }
  const item = s.assistantHistory.find((r) => r.owner === me.id && r.id === a.id)
  const draft = byId(item?.drafts || [], a.draft)
  requireThat(draft?.status === 'pending', 'This draft is unavailable or already handled.')
  if (a.type === 'business.discard') {
    draft.status = 'discarded'
    return { message: 'Draft discarded.' }
  }
  requireThat(a.type === 'business.approve' && a.approved === true, 'Approve the message before sending.')
  const p = byId(s.projects, draft.project)
  const slot = byId(p?.appointments || [], draft.appointment)
  requireThat(
    p?.artist === me.id &&
      p.collector === draft.client &&
      p.status === 'active' &&
      slot?.status === 'scheduled' &&
      slot.start === draft.start &&
      Date.parse(slot.start) > Date.now(),
    'This appointment changed or passed. Draft a new reminder.',
  )
  const content = text(a.text, 2000)
  message(s, me.id, draft.client, content, '', p.id)
  Object.assign(draft, { status: 'sent', text: content, sent: now() })
  return { message: 'Reminder sent.' }
}

export function actBusiness(s, me, a) {
  if (a.type.startsWith('business.studio.')) return studioAction(s, me, a)
  if (['business.ask', 'business.approve', 'business.discard'].includes(a.type)) return assistantAction(s, me, a)
  return clientAction(s, me, a)
}
