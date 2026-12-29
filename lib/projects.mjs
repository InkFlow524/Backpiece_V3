import { checkImage, message, notify, now, uid } from './common.mjs'
import { canManageAppointments } from './business.mjs'
const hour = 3600000
const day = 24 * hour

function requireThat(condition, error) {
  if (!condition) throw new Error(error)
}

function text(value, field, max = 2000, required = false) {
  const result = typeof value === 'string' ? value.trim() : ''
  requireThat(!required || result, `Enter ${field}.`)
  requireThat(result.length <= max, `Keep ${field} under ${max + 1} characters.`)
  return result
}

function number(value, field, min, max, integer = true) {
  requireThat(
    Number.isFinite(value) && (!integer || Number.isInteger(value)) && value >= min && value <= max,
    `Enter ${field} between ${min} and ${max}${integer ? ' (whole numbers)' : ''}.`,
  )
  return value
}

function newProject(artist, collector, fields) {
  return {
    id: uid(),
    artist: artist.id,
    collector,
    kind: 'consult',
    post: '',
    image: '',
    placement: '',
    style: '',
    size: '',
    description: '',
    availability: '',
    budget: 0,
    price: 0,
    deposit: 0,
    paid: 0,
    rate: artist.rate || 0,
    estimated: 0,
    balance: 0,
    status: 'requested',
    created: now(),
    appointments: [],
    sessions: [],
    ledger: [],
    offers: [],
    notes: [],
    aftercare: [],
    materials: [],
    timeline: [],
    ...fields,
  }
}

function event(p, author, title, note = '', created = now()) {
  p.timeline.push({ id: uid(), author, title, note, created })
  p.updated = created
}

// Dollar amounts and minutes are integers. Corrections are new entries, never edits.
function entry(p, kind, author, amount, minutes, note, extra = {}) {
  requireThat(p.balance + minutes >= 0, 'Not enough hours in this project’s Hour Bank.')
  requireThat(p.paid + amount >= 0, 'This correction would overdraw project payments.')
  const item = { id: uid(), kind, author, amount, minutes, note, created: now(), ...extra }
  p.ledger.push(item)
  p.balance += minutes
  p.paid += amount
  return item
}

function appointment(start, minutes, note = '') {
  return { id: uid(), start, minutes, note, status: 'scheduled' }
}

export function seedProjects(s) {
  const artist = s.users.find((u) => u.id === 'artist')
  const work = s.posts.filter(
    (p) => p.author === artist.id && ['work', 'healed'].includes(p.kind) && p.privacy === 'public',
  )
  const rate = artist.rate || 180
  const today = new Date()
  today.setUTCHours(18, 0, 0, 0)
  const at = (days) => new Date(today.getTime() + days * day).toISOString()
  const p = newProject(artist, 'collector', {
    id: 'sleeve',
    title: 'Undertow',
    placement: work[0]?.placement || 'Left arm',
    style: 'Japanese',
    size: 'Half sleeve',
    image: '/art/undertow.webp',
    status: 'active',
    description:
      'A Japanese koi swimming upstream through a sweep of waves. Carry the flow toward the shoulder, with space around the elbow.',
    price: rate * 16,
    deposit: 150,
    rate,
    estimated: 16,
    created: at(-75),
  })
  event(p, p.collector, 'Consultation requested', p.description, p.created)
  event(p, p.artist, 'Consultation accepted', 'Plan for four sittings, starting at the shoulder.', at(-72))
  entry(p, 'deposit', p.collector, 150, 0, 'Booking deposit', { created: at(-70) })
  entry(p, 'purchase', p.collector, 8 * rate, 480, '8-hour block', { created: at(-62) })
  p.materials.push({
    id: uid(),
    author: p.artist,
    created: at(-58),
    kind: 'revision',
    image: '/art/undertow-stencil.webp',
    note: 'Revised stencil with a stronger curve through the waves.',
    private: false,
  })
  event(p, p.artist, 'Design revision shared', 'Adjusted the flow of the waves.', at(-58))
  for (const [days, minutes, image, note] of [
    [-55, 180, '/art/undertow-lines.webp', 'Mapped the sleeve and outlined the koi.'],
    [-18, 120, '/art/undertow-session.webp', 'Finished the wave linework and started shading the scales.'],
  ]) {
    const appt = appointment(at(days), minutes)
    appt.status = 'completed'
    p.appointments.push(appt)
    const session = { id: uid(), appointment: appt.id, minutes, note, image, created: at(days) }
    p.sessions.push(session)
    entry(p, 'session', p.artist, 0, -minutes, note, { session: session.id, created: session.created })
    event(p, p.artist, `Session ${p.sessions.length} completed`, note, session.created)
  }
  p.notes.push({ id: uid(), created: at(-18), note: 'Prepare a second stencil for the inner arm.' })
  p.aftercare.push({
    id: uid(),
    created: at(-18),
    note: 'Follow the dressing instructions we discussed. Wash gently with clean hands and avoid soaking until healed. Send me a photo before the next sitting.',
  })
  p.appointments.push(appointment(at(5), 240, 'Upper arm shading and water details'))
  event(p, p.artist, 'Appointment booked', 'Upper arm shading and water details', at(-2))
  for (const m of s.messages) {
    if ([p.artist, p.collector].includes(m.from) && [p.artist, p.collector].includes(m.to)) m.project = p.id
  }

  const request = newProject(artist, 'collector2', {
    id: 'moth',
    title: 'Lunar moth',
    placement: 'Upper back',
    size: '6 inches',
    description: 'A symmetrical moth with a crescent moon and delicate stippling.',
    image: s.posts.find((item) => item.id === 'flash1' && item.privacy === 'public')?.image || '',
    style: 'Fine line',
    budget: 850,
    created: at(-1),
  })
  if (request.image)
    request.materials.push({
      id: uid(),
      author: request.collector,
      image: request.image,
      kind: 'reference',
      created: request.created,
      private: false,
      note: 'Inspiration for the wings.',
    })
  event(request, request.collector, 'Consultation requested', request.description, request.created)
  const done = newProject(artist, 'collector', {
    id: 'keepsake',
    title: work[1]?.title || 'Red Sun',
    placement: work[1]?.placement || 'Upper arm',
    style: work[1]?.style || 'Japanese',
    status: 'completed',
    image: work[1]?.image || '/art/red-sun.webp',
    price: 2 * rate,
    rate,
    estimated: 2,
    created: at(-120),
  })
  const finished = {
    id: uid(),
    created: at(-90),
    appointment: '',
    minutes: 120,
    note: 'Final details and shading.',
    image: done.image,
  }
  done.sessions.push(finished)
  entry(done, 'payment', done.collector, done.price, 0, 'Paid in full', { created: finished.created })
  if (done.image)
    done.materials.push({
      id: uid(),
      author: done.artist,
      created: finished.created,
      kind: 'work',
      image: done.image,
      note: 'Final piece',
      private: false,
    })
  event(done, done.artist, 'Project completed', '', finished.created)
  s.projects = [p, request, done]
}

function participant(p, me) {
  return (me.role === 'artist' && p.artist === me.id) || (me.role === 'collector' && p.collector === me.id)
}

export function viewProjects(s, me) {
  const projects = s.projects
    .filter((p) => participant(p, me))
    .map((p) => {
      const artist = p.artist === me.id
      const { notes, ...shared } = p
      const materials = p.materials.filter((m) => artist || !m.private)
      // The post composer resolves both progress and finished work by material ID.
      for (const { id, image, note, created } of p.sessions) {
        if (image && !materials.some((m) => m.kind === 'work' && m.image === image)) {
          materials.push({ id, image, note, created, author: p.artist, kind: 'progress', private: false })
        }
      }
      return {
        ...shared,
        ...(artist ? { notes } : {}),
        materials: materials.sort((a, b) => a.created.localeCompare(b.created)),
      }
    })
  return { projects }
}

function intake(a) {
  return {
    title: text(a.title, 'a project title', 100, true),
    placement: text(a.placement, 'a placement', 120, true),
    style: text(a.style, 'a style', 100),
    size: text(a.size, 'a size', 100),
    description: text(a.description, 'a design concept', 2000, true),
    budget: number(a.budget ?? 0, 'a budget', 0, 1000000),
    availability: text(a.availability, 'availability', 500),
  }
}

function quote(a) {
  const price = number(a.price, 'a cost', 1, 1000000)
  const deposit = number(a.deposit, 'a deposit', 0, price)
  const estimated = number(a.estimated, 'estimated hours', 0.25, 1000, false)
  return { price, deposit, estimated }
}

function checkout(a, due) {
  requireThat(a.checkout === 'test', 'Confirm test checkout. No real money will move.')
  requireThat(a.amount === due, 'This amount has changed. Refresh and review the total.')
}

function claim(s, me, a) {
  const post = s.posts.find((p) => p.id === a.post && p.kind === 'flash')
  const artist = s.users.find((u) => u.id === post?.author && u.role === 'artist')
  requireThat(
    artist && (post.privacy === 'public' || (post.privacy === 'followers' && artist.followers.includes(me.id))),
    'This design is unavailable.',
  )
  const count = post.claimCount || 0
  const limit = post.exclusive ? 1 : post.limit || 0
  requireThat(!post.claimedBy && (!limit || count < limit), 'This design has sold out.')
  requireThat(
    !s.projects.some((p) => p.post === post.id && p.collector === me.id && p.status === 'active'),
    'You already have a project for this design.',
  )
  const price = number(post.price, 'a flash price', 1, 1000000)
  const deposit = number(post.deposit, 'a deposit', 0, price)
  checkout(a, deposit)
  requireThat(a.price === price, 'The flash price has changed. Review the design again.')
  const p = newProject(artist, me.id, {
    kind: 'flash',
    post: post.id,
    title: post.title,
    image: post.image,
    style: post.style,
    placement: text(a.placement || post.placement, 'a placement', 120, true),
    size: post.size || '',
    description: text(a.description, 'booking notes', 2000) || post.caption,
    estimated: artist.rate ? Math.ceil((price / artist.rate) * 4) / 4 : 0,
    status: 'active',
    price,
    deposit,
  })
  if (deposit) entry(p, 'deposit', me.id, deposit, 0, 'Flash booking deposit · test checkout')
  // The state transaction locks inventory through project creation and checkout.
  post.claimCount = count + 1
  if (post.exclusive) post.claimedBy = me.id
  return p
}

function startProject(s, me, a) {
  const manual = a.type === 'project.create'
  requireThat(
    me.role === (manual ? 'artist' : 'collector'),
    'This booking action is unavailable for your account.',
  )
  let p, title
  if (a.type === 'project.claim') {
    p = claim(s, me, a)
    title = 'Flash claimed'
  } else {
    const artist = manual ? me : s.users.find((u) => u.id === a.artist && u.role === 'artist')
    const collector = manual ? s.users.find((u) => u.id === a.collector && u.role === 'collector') : me
    requireThat(artist && (artist.open || manual), 'This artist’s books are closed.')
    requireThat(collector, 'Choose a collector.')
    const image = checkImage(s, me, a.image)
    p = newProject(artist, collector.id, { ...intake(a), image })
    if (image)
      p.materials.push({
        id: uid(),
        kind: 'reference',
        image,
        created: p.created,
        author: me.id,
        note: '',
        private: false,
      })
    if (manual) {
      Object.assign(p, quote(a))
      p.status = p.deposit ? 'accepted' : 'active'
    }
    title = manual ? 'Project created' : 'Consultation requested'
  }
  event(p, me.id, title, p.description)
  s.projects.unshift(p)
  message(s, me.id, manual ? p.collector : p.artist, `${title}: ${p.title}\n${p.description || ''}`, '', p.id)
  return { id: p.id, message: title }
}

function book(s, p, a) {
  const start = typeof a.start === 'string' ? Date.parse(a.start) : NaN
  const minutes = number(a.minutes, 'appointment minutes', 15, 720)
  const note = text(a.note, 'appointment details', 500)
  const old = a.appointment ? scheduled(p, a.appointment) : null
  requireThat(
    start > Date.now() && start < Date.now() + 730 * day,
    'Choose a future appointment within two years.',
  )
  const conflict = s.projects.some(
    (other) =>
      (other.artist === p.artist || other.collector === p.collector) &&
      other.appointments.some(
        (item) =>
          item !== old &&
          item.status === 'scheduled' &&
          Date.parse(item.start) < start + minutes * 60000 &&
          start < Date.parse(item.start) + item.minutes * 60000,
      ),
  )
  requireThat(!conflict, 'That time overlaps another booking. Choose a different time.')
  const next = appointment(new Date(start).toISOString(), minutes, note)
  if (old) {
    old.status = 'cancelled'
    old.reason = 'Rescheduled'
    old.replacement = next.id
  }
  p.appointments.push(next)
  return next
}

function scheduled(p, id) {
  const found = p.appointments.find((item) => item.id === id && item.status === 'scheduled')
  requireThat(found, 'Choose an existing scheduled appointment.')
  return found
}

function recordSession(p, s, me, a) {
  const appt = a.appointment ? scheduled(p, a.appointment) : null
  const minutes = number(a.minutes, 'actual minutes', 1, 720)
  const used = number(a.used ?? 0, 'bank minutes used', 0, minutes)
  const note = text(a.note, 'a session note')
  const image = checkImage(s, me, a.image)
  const session = { id: uid(), appointment: appt?.id || '', minutes, note, image, created: now() }
  if (used) entry(p, 'session', me.id, 0, -used, `Session ${p.sessions.length + 1}`, { session: session.id })
  if (appt) appt.status = 'completed'
  p.sessions.push(session)
}

export function actProjects(s, me, a) {
  if (['project.create', 'project.consult', 'project.claim'].includes(a.type)) return startProject(s, me, a)
  const p = s.projects.find((project) => project.id === a.id)
  const studioBooking = me.role === 'studio' && ['project.book', 'project.cancelAppointment'].includes(a.type)
  requireThat(
    p && (participant(p, me) || (studioBooking && canManageAppointments(s, me, p.artist))),
    'Project unavailable.',
  )
  const artist = p.artist === me.id
  const other = artist ? p.collector : p.artist
  const artistOnly = () => requireThat(artist, 'Only the project artist can do that.')
  const active = () => requireThat(p.status === 'active', 'This project is not active.')
  const share = (title, note = '') => {
    event(p, me.id, title, note)
    notify(s, other, `${p.title} · ${title}`, `project/${p.id}`)
    if (studioBooking) notify(s, p.collector, `${p.title} · ${title}`, `project/${p.id}`)
    return { id: p.id, message: title }
  }
  const note = text(a.note, 'a note', 3000)
  const requiredNote = () => text(note, 'a note', 3000, true)
  switch (a.type) {
    case 'project.accept':
      artistOnly()
      requireThat(p.status === 'requested', 'This request is closed.')
      Object.assign(p, quote(a))
      p.status = p.deposit ? 'accepted' : 'active'
      return share('Consultation accepted', note)
    case 'project.decline':
      artistOnly()
      requireThat(p.status === 'requested', 'This request is closed.')
      p.status = 'declined'
      return share('Consultation declined', note)
    case 'project.cancel':
      requireThat(['requested', 'accepted', 'active'].includes(p.status), 'Project already closed.')
      requireThat(!p.balance, 'Resolve remaining Hour Bank time with the artist before cancelling.')
      p.status = 'cancelled'
      for (const item of p.appointments) {
        if (item.status === 'scheduled') Object.assign(item, { status: 'cancelled', reason: 'Project cancelled' })
      }
      return share('Project cancelled', note)
    case 'project.pay': {
      requireThat(!artist, 'Only the collector can check out.')
      requireThat(['accepted', 'active', 'completed'].includes(p.status), 'This project is closed.')
      const deposit = p.status === 'accepted'
      requireThat(a.purpose === (deposit ? 'deposit' : 'balance'), 'Refresh and review the payment due.')
      const due = deposit ? p.deposit : p.price - p.paid
      requireThat(due > 0, 'Nothing left to pay.')
      checkout(a, due)
      const kind = deposit ? 'deposit' : 'payment'
      entry(p, kind, me.id, due, 0, deposit ? 'Booking deposit · test checkout' : 'Final payment · test checkout')
      if (deposit) p.status = 'active'
      return share(deposit ? 'Deposit paid' : 'Balance paid', `$${due} · test checkout`)
    }
    case 'project.book': {
      active()
      const item = book(s, p, a)
      return share(a.appointment ? 'Appointment rescheduled' : 'Appointment booked', item.note)
    }
    case 'project.cancelAppointment': {
      active()
      const item = scheduled(p, a.appointment)
      Object.assign(item, { status: 'cancelled', reason: note })
      return share('Appointment cancelled', note)
    }
    case 'project.session':
      artistOnly()
      active()
      recordSession(p, s, me, a)
      return share(`Session ${p.sessions.length} completed`, note)
    case 'project.complete': {
      artistOnly()
      active()
      requireThat(p.sessions.length, 'Record a session before completing the project.')
      requireThat(
        !p.appointments.some((item) => item.status === 'scheduled'),
        'Finish or cancel all scheduled sessions first.',
      )
      requireThat(!p.balance, 'Resolve unused Hour Bank time before completing the project.')
      const image = checkImage(s, me, a.image)
      if (image)
        p.materials.push({ id: uid(), author: me.id, image, note, created: now(), kind: 'work', private: false })
      p.status = 'completed'
      return share('Project completed', note)
    }
    case 'project.offer': {
      artistOnly()
      active()
      const minutes = number(a.minutes, 'block minutes', 15, 6000)
      const amount = number(a.amount, 'a block price', 1, 1000000)
      p.offers.push({ id: uid(), minutes, amount, note, created: now(), status: 'open' })
      return share('Hour block offered', note)
    }
    case 'project.purchase': {
      active()
      const offer = a.offer && p.offers.find((o) => o.id === a.offer && o.status === 'open')
      requireThat(!a.offer || (offer && !artist), 'That offer is unavailable.')
      const minutes = offer ? offer.minutes : number(a.minutes, 'block minutes', 15, 6000)
      const amount = offer
        ? offer.amount
        : artist
          ? number(a.amount, 'a block price', 1, 1000000)
          : Math.round((minutes * p.rate) / 60)
      requireThat(amount > 0, 'Ask the artist to offer a block first.')
      if (!artist) checkout(a, amount)
      entry(p, 'purchase', me.id, amount, minutes, artist ? requiredNote() : 'Hour block · test checkout', {
        offer: offer?.id || '',
      })
      if (offer) offer.status = 'purchased'
      return share('Hours purchased', `${minutes} minutes · $${amount}`)
    }
    case 'project.adjust': {
      artistOnly()
      active()
      const minutes = number(a.minutes, 'a time change', -6000, 6000)
      requireThat(minutes, 'Enter a non-zero change.')
      entry(p, 'adjustment', me.id, 0, minutes, requiredNote())
      return share('Hour Bank adjusted', note)
    }
    case 'project.correct': {
      artistOnly()
      active()
      const item = p.ledger.find((e) => e.id === a.entry && ['purchase', 'session', 'adjustment'].includes(e.kind))
      requireThat(item && !p.ledger.some((e) => e.reverses === item.id), 'This entry cannot be reversed.')
      entry(p, 'correction', me.id, -item.amount, -item.minutes, requiredNote(), { reverses: item.id })
      return share('Hour Bank correction', note)
    }
    case 'project.note':
      artistOnly()
      p.notes.push({ id: uid(), created: now(), note: requiredNote() })
      return { id: p.id, message: 'Private note saved' }
    case 'project.aftercare':
      artistOnly()
      requireThat(['active', 'completed'].includes(p.status), 'Aftercare is unavailable for this project.')
      p.aftercare.push({ id: uid(), created: now(), note: requiredNote() })
      return share('Aftercare instructions shared')
    case 'project.material': {
      const labels = {
        reference: 'Reference',
        revision: 'Design revision',
        progress: 'Progress photo',
        work: 'Completed artwork',
        healed: 'Healed photo',
      }
      requireThat(
        typeof a.kind === 'string' &&
          Object.hasOwn(labels, a.kind) &&
          (artist || ['reference', 'healed'].includes(a.kind)),
        'Choose an available image type.',
      )
      const image = checkImage(s, me, a.image)
      requireThat(image, 'Upload an image first.')
      requireThat(
        a.private === undefined || typeof a.private === 'boolean',
        'Choose whether this is a private draft.',
      )
      requireThat(artist || !a.private, 'Only artists can save private drafts.')
      const draft = a.private === true
      p.materials.push({ id: uid(), author: me.id, image, kind: a.kind, created: now(), note, private: draft })
      if (draft) return { id: p.id, message: 'Private draft saved' }
      return share(`${labels[a.kind]} added`, note)
    }
    case 'project.shareDraft': {
      artistOnly()
      const draft = p.materials.find((m) => m.id === a.material && m.private)
      requireThat(draft, 'Choose a private draft.')
      draft.private = false
      return share('Design shared with collector', draft.note)
    }
    case 'project.message':
      message(s, me.id, other, requiredNote(), checkImage(s, me, a.image), p.id)
      p.updated = now()
      return { id: p.id }
    default:
      throw new Error('Unknown project action.')
  }
}
