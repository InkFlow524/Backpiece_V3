import { now, text, uid } from '../common.mjs'
import { postTransaction, projectFinance, publicLedger } from '../finance.mjs'
import { check, integer, prorate, toCents } from '../finance/money.mjs'
import { canContact, canViewPost } from '../privacy.mjs'
import { purposes } from './labels.mjs'

export const expired = (p) => p.status === 'reserved' && Date.parse(p.expires) <= Date.now()
export const holding = (p) => !expired(p) && ['reserved', 'processing'].includes(p.status)
export const busy = (p) => holding(p) || p.status === 'refunding'
export const projectFor = (s, p) => s.projects.find((work) => work.id === p.project)

export function available(s, actor, post, except = '') {
  const holds = (s.payments || []).filter((p) => p.post === post.id && p.id !== except && holding(p))
  const limit = post.exclusive ? 1 : post.limit || 0
  check(!post.claimedBy && (!limit || (post.claimCount || 0) + holds.length < limit),
    'This edition is reserved or sold out.')
  check(!holds.some((p) => p.actor === actor) &&
    !s.projects.some((p) => p.post === post.id && p.collector === actor && ['active','accepted'].includes(p.status)),
    'You already have a checkout or project for this design.')
}

function flashQuote(s, me, a, except) {
  const post = s.posts.find((item) => item.id === a.post && item.kind === 'flash')
  const artist = s.users.find((u) => u.id === post?.author && u.role === 'artist')
  check(artist && canViewPost(s, me.id, post) && canContact(s, me.id, artist.id), 'Design unavailable.')
  available(s, me.id, post, except)
  const price = toCents(post.price), deposit = toCents(post.deposit)
  check(price > 0 && deposit >= 0 && deposit <= price && price === a.priceCents, 'Review the updated flash price.')
  return {
    actor: me.id, artist: artist.id, post: post.id, title: post.title, priceCents: price,
    amountCents: a.purpose === 'flashPurchase' ? price : deposit,
    placement: text(a.placement || post.placement, 120), description: text(a.description, 2000, true),
  }
}

export function quote(s, me, a, except) {
  check(me.role === 'collector', 'Only the collector can check out.')
  check(Object.hasOwn(purposes, a.purpose), 'Choose a payment type.')
  if (a.purpose === 'flashDeposit' || a.purpose === 'flashPurchase') return flashQuote(s, me, a, except)
  const project = projectFor(s, a)
  check(project && project.collector === me.id, 'Project unavailable.')
  check(!s.payments.some((other) => other.project === project.id && busy(other)), 'Resolve the existing payment first.')
  check(publicLedger(project).length === a.version, 'Payments changed. Refresh and review the total.')
  const { balanceCents, depositDueCents, bankCapacityCents } = projectFinance(project)
  const result = { project: project.id, actor: me.id, artist: project.artist, title: project.title,
    version: a.version }
  if (a.purpose === 'deposit') {
    check(project.status === 'accepted' && depositDueCents > 0, 'No booking deposit is due.')
    return { ...result, amountCents: Math.min(depositDueCents, balanceCents) }
  }
  check(['active','completed'].includes(project.status), 'The project is not available for this payment.')
  if (a.purpose === 'hours') {
    check(project.status === 'active', 'Hour Bank is closed.')
    const offer = a.offer && project.offers.find((o) => o.id === a.offer && o.status === 'open')
    check(!a.offer || offer, 'That offer is no longer available.')
    const minutes = integer(offer ? offer.minutes : a.minutes, 'minutes', 15, 6000)
    const amountCents = offer ? offer.amountCents ?? toCents(offer.amount)
      : prorate(project.rateCents ?? toCents(project.rate), minutes, 60)
    check(amountCents > 0, 'Ask the artist to offer a block first.')
    check(amountCents <= bankCapacityCents, 'This block exceeds the amount available for future work.')
    return { ...result, minutes, amountCents, offer: offer?.id || '' }
  }
  if (a.purpose === 'tip') return { ...result, amountCents: integer(a.amountCents, 'tip cents', 1, 1000000) }
  check(balanceCents > 0, 'The balance has already been paid.')
  const amountCents = a.purpose === 'partial' ? integer(a.amountCents, 'cents', 1, balanceCents - 1) : balanceCents
  return { ...result, amountCents }
}

// The claim and its only ledger entry commit together. Do not call the old
// simulated project.claim path: that path would book a second deposit.
function claim(s, p) {
  const post = s.posts.find((item) => item.id === p.post)
  const artist = s.users.find((u) => u.id === p.artist)
  check(post && post.author === p.artist && artist && toCents(post.price) === p.priceCents, 'Review this claim.')
  available(s, p.actor, post, p.id)
  const project = {
    id: uid(), artist: p.artist, collector: p.actor, kind: 'flash', post: p.post, title: p.title,
    image: post.image, style: post.style, placement: p.placement, description: p.description || post.caption,
    size: post.size || '', availability: '', budget: 0, price: post.price, deposit: post.deposit, paid: 0,
    rate: artist.rate || 0, estimated: artist.rate ? Math.ceil(post.price / artist.rate * 4) / 4 : 0,
    balance: 0, status: 'active', created: now(), appointments: [], sessions: [], ledger: [],
    offers: [], notes: [], aftercare: [], materials: [], timeline: [],
  }
  post.claimCount = (post.claimCount || 0) + 1
  if (post.exclusive) post.claimedBy = p.actor
  p.project = project.id
  s.projects.unshift(project)
  return project
}

function timeline(project, p, title, author) {
  project.updated = now()
  project.timeline.push({ id: uid(), title, author, created: project.updated,
    note: `${p.mode === 'stripe' ? 'Stripe test' : 'Simulation'} · ${p.id.slice(0, 8)}` })
}

export function credit(s, p) {
  if (p.status !== 'processing') return
  const project = p.post ? claim(s, p) : projectFor(s, p)
  check(project && project.artist === p.artist && project.collector === p.actor, 'Payment project unavailable.')
  const kind = { deposit: 'deposit', flashDeposit: 'deposit', hours: 'purchase', tip: 'tip' }[p.purpose] || 'payment'
  if (p.amountCents) {
    const line = postTransaction(project, {
      kind, author: p.actor, amountCents: p.amountCents, minutes: p.minutes || 0, offer: p.offer || '',
      note: purposes[p.purpose], method: p.mode === 'stripe' ? 'stripe' : 'test',
      reference: `bp:${p.id}`, idempotencyKey: `bp:pay:${p.id}`,
    })
    p.entry = line.id
  }
  if (p.offer) project.offers.find((o) => o.id === p.offer).status = 'purchased'
  if (kind === 'deposit') project.status = 'active'
  p.status = 'paid'
  p.paidAt = now()
  timeline(project, p, p.post ? 'Flash claimed' : p.purpose === 'hours' ? 'Hours purchased' : `${purposes[p.purpose]} received`, p.actor)
}

export function refundLine(project, p, refund) {
  return postTransaction(project, {
    kind: 'refund', author: p.artist, amountCents: refund.amountCents, refundOf: p.entry,
    note: `${purposes[p.purpose]} refund`, method: p.mode === 'stripe' ? 'stripe' : 'test',
    reference: `bp:${refund.id}`, idempotencyKey: `bp:refund:${refund.id}`,
  })
}

export function refundPaid(s, p, refund) {
  if (refund.status !== 'pending') return
  const project = projectFor(s, p)
  refund.entry = refundLine(project, p, refund).id
  refund.status = 'succeeded'
  refund.completed = now()
  p.refundedCents += refund.amountCents
  p.status = p.refundedCents === p.amountCents ? 'refunded' : 'partial_refund'
  if (project.status === 'active' && p.purpose === 'deposit' && !project.sessions.length &&
      projectFinance(project).depositDueCents > 0) project.status = 'accepted'
  timeline(project, p, 'Refund issued', p.artist)
}

// Refunding cash or cancelling a project does not by itself authorize
// reselling a tattoo. Only the artist may return a fully unwound claim.
export function release(s, p) {
  const project = projectFor(s, p)
  const post = s.posts.find((item) => item.id === p.post)
  check(post && project?.post === post.id && project.status === 'cancelled' &&
    !project.sessions.length && !project.balance && !projectFinance(project).paidCents &&
    (p.status === 'refunded' || (!p.amountCents && p.status === 'paid')) &&
    !s.payments.some((other) => other.project === project.id && busy(other)),
    'Cancel this unused project and refund all project payments before relisting.')
  check(post.claimCount > 0 && (!post.exclusive || post.claimedBy === p.actor), 'Inventory has changed.')
  post.claimCount--
  if (post.exclusive) delete post.claimedBy
  p.released = now()
  timeline(project, p, 'Flash returned to inventory', p.artist)
}
