import { createHash } from 'node:crypto'
import { now, uid } from '../common.mjs'
import { check } from '../finance/money.mjs'
import { projectFor } from './checkout.mjs'
import { stripeReady } from './provider.mjs'

const labelPattern = /^bp-slot-(artist|studio)-[a-f0-9]{16}$/
const mapPattern = /^acct_test_[a-zA-Z0-9]{8,}$/

// Operator opt-in only. Default off. Never enables Connect API execution in this module.
export function connectPrepEnabled(env = process.env) {
  return env.STRIPE_CONNECT_TEST_PREP === '1'
}

export function connectExecutionEnabled(env = process.env) {
  return false
}

// Illustrative Backpiece label — not a Stripe Connected Account id and never sent as transfer_data[destination].
export function displaySlotLabel(kind, id) {
  const hash = createHash('sha256').update(`bp-slot:v1:${kind}:${id}`).digest('hex').slice(0, 16)
  return `bp-slot-${kind}-${hash}`
}

export function normalizeConnectMap(s) {
  if (!Array.isArray(s.connectTestRecipients)) s.connectTestRecipients = []
}

function rosterDigest(studio) {
  if (!studio?.members?.length) return ''
  const ids = studio.members.map((m) => m.artist).sort()
  return createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 16)
}

function lookupMap(s, routing) {
  normalizeConnectMap(s)
  return s.connectTestRecipients.find((row) => routing.mode === 'studio'
    ? row.studio === routing.studio && row.artist === routing.artist
    : row.artist === routing.artist && !row.studio)
}

// Trusted server registry: optional Stripe *test-mode* connected account id per artist or studio pair.
export function registerTestRecipient(s, me, a) {
  check(me.role === 'artist', 'Only artists can register a test recipient mapping.')
  check(connectPrepEnabled(a.env), 'Connect preparation is disabled.')
  const recipient = typeof a.recipient === 'string' ? a.recipient.trim() : ''
  check(mapPattern.test(recipient), 'Enter a Stripe test connected account id (acct_test_…).')
  const studio = typeof a.studio === 'string' ? a.studio.trim() : ''
  if (studio) {
    const roster = s.studios?.find((st) => st.id === studio)
    check(roster?.members?.some((m) => m.artist === me.id), 'Choose a studio on your roster.')
  }
  normalizeConnectMap(s)
  const row = {
    id: uid(), artist: me.id, studio, recipient, created: now(),
    note: 'Server-side test mapping only. Never used for live transfers in this build.',
  }
  const prior = s.connectTestRecipients.findIndex((item) => item.artist === row.artist && item.studio === row.studio)
  if (prior >= 0) {
    s.connectTestRecipients[prior] = { ...s.connectTestRecipients[prior], recipient, created: row.created }
    return { id: s.connectTestRecipients[prior].id, message: 'Test recipient mapping saved (display and preview only).' }
  }
  s.connectTestRecipients.push(row)
  return { id: row.id, message: 'Test recipient mapping saved (display and preview only).' }
}

export function resolveRouting(s, payment) {
  const artist = payment.artist
  const project = payment.project ? projectFor(s, payment) : null
  const studio = typeof project?.studio === 'string' ? project.studio.trim() : ''
  const base = { mode: 'platform', artist, studio: '', label: '', mapId: '' }
  if (!connectPrepEnabled(payment.env)) return base
  if (studio) {
    const roster = s.studios?.find((st) => st.id === studio)
    check(roster?.members?.some((m) => m.artist === artist), 'Assigned studio is not on this artist’s roster.')
    const routing = {
      mode: 'studio', artist, studio, label: displaySlotLabel('studio', studio), mapId: '',
    }
    const map = lookupMap(s, routing)
    if (map) routing.mapId = map.id
    return routing
  }
  const routing = { mode: 'artist', artist, studio: '', label: displaySlotLabel('artist', artist), mapId: '' }
  const map = lookupMap(s, routing)
  if (map) routing.mapId = map.id
  return routing
}

export function lockRouting(s, payment, routing) {
  check(payment.artist === routing.artist, 'Payment artist mismatch.')
  if (routing.studio) check(routing.mode === 'studio', 'Invalid studio routing.')
  if (routing.label) check(labelPattern.test(routing.label), 'Invalid display label.')
  if (payment.routing) {
    for (const key of ['mode', 'artist', 'studio', 'label', 'mapId'])
      check(payment.routing[key] === routing[key], 'Payment routing is already locked.')
    return
  }
  const roster = routing.studio ? s.studios?.find((st) => st.id === routing.studio) : null
  payment.routing = {
    ...routing,
    frozen: {
      at: now(),
      artist: routing.artist,
      studio: routing.studio || '',
      roster: rosterDigest(roster),
    },
  }
}

export function rejectClientRouting(a) {
  for (const key of ['destination', 'connect', 'studio', 'payee', 'transfer', 'account', 'recipient'])
    check(a[key] === undefined, 'Choose checkout from Backpiece only.')
}

// Shipped today: descriptive metadata only. No destination charge fields on the wire.
export function routingMetadata(routing) {
  const meta = {
    'metadata[bp_payee_artist]': routing.artist,
    'metadata[bp_connect_mode]': routing.mode,
    'metadata[bp_commercial_authority]': 'finance',
    'metadata[bp_connect_exec]': 'inactive',
  }
  if (routing.studio) meta['metadata[bp_payee_studio]'] = routing.frozen?.studio || routing.studio
  if (routing.label) meta['metadata[bp_connect_label]'] = routing.label
  if (routing.mapId) meta['metadata[bp_connect_map_id]'] = routing.mapId
  return meta
}

export function metadataMatches(payment, meta = {}) {
  if (!payment.routing || payment.routing.mode === 'platform') {
    return !meta.bp_connect_label && !meta.bp_connect_map_id &&
      (!meta.bp_connect_mode || meta.bp_connect_mode === 'platform')
  }
  const r = payment.routing
  return meta.bp_payee_artist === r.frozen?.artist && meta.bp_connect_mode === r.mode &&
    meta.bp_commercial_authority === 'finance' && meta.bp_connect_exec === 'inactive' &&
    (!r.frozen?.studio || meta.bp_payee_studio === r.frozen.studio) &&
    (!r.label || meta.bp_connect_label === r.label) &&
    (!r.mapId || meta.bp_connect_map_id === r.mapId)
}

export function verifyPrepCapability(env, payment) {
  const prep = connectPrepEnabled(env)
  const routing = payment?.routing
  const inactive = [
    'stripe.connect.account_onboarding',
    'payment_intent.transfer_data.destination',
    'payment_intent.application_fee_amount',
    'transfer.create',
    'payout.create',
    'connect.capability_verification_api',
  ]
  if (!prep) return { prep: false, capable: false, execution: 'disabled', inactive, note: 'STRIPE_CONNECT_TEST_PREP is off.' }
  const stripe = payment?.mode === 'stripe' ? stripeReady(env) : true
  return {
    prep: true,
    capable: stripe && !!routing,
    execution: 'disabled',
    inactive,
    note: 'Preparation and offline previews only. Execution remains disabled even when STRIPE_CONNECT_TEST_PREP=1.',
  }
}

// Offline blueprint of destination-charge parameters for adapter review — never POSTed.
export function previewConnectRequest(s, payment, env = payment.env) {
  const routing = payment.routing
  const capability = verifyPrepCapability(env, payment)
  const map = routing ? lookupMap(s, routing) : null
  const base = {
    displayOnly: true,
    execution: 'disabled',
    capability,
    label: routing?.label || '',
    labelNote: 'Display-only Backpiece slot label. Not a Stripe account id.',
    frozenRecipient: routing?.frozen || null,
    commercialAuthority: 'finance',
  }
  if (!routing || routing.mode === 'platform') return { ...base, wouldSend: null }
  const mapped = map?.recipient || null
  return {
    ...base,
    mapId: routing.mapId || null,
    mappedRecipient: mapped,
    mappedNote: mapped
      ? 'Optional operator-registered acct_test_… id for future activation only.'
      : 'No server mapping — register via stripe.connect.register before a future go-live.',
    wouldSendIfActivated: {
      payment_intent: {
        amount: payment.amountCents,
        currency: 'usd',
        transfer_data: { destination: mapped || '<unmapped-acct_test>' },
      },
      refund: {
        payment_intent: payment.intent || '<pi_test>',
        amount: payment.refunds.find((r) => r.status === 'pending')?.amountCents ?? null,
      },
    },
    notSentToday: [
      'transfer_data.destination',
      'on_behalf_of',
      'application_fee_amount',
      'separate transfer or payout objects',
    ],
  }
}

export function viewConnect(me, payment, env, s) {
  const prep = connectPrepEnabled(env)
  if (!prep) {
    return {
      prep: false, transfers: false, onboarding: false, execution: 'disabled', mode: 'platform', flag: 'off',
      summary: 'Connect preparation is off. Platform settlement only; Finance commercial owns commission/rent.',
      inactive: verifyPrepCapability(env, {}).inactive,
    }
  }
  const routing = payment?.routing
  const mode = routing?.mode || 'platform'
  const preview = payment ? previewConnectRequest(s, payment, env) : null
  return {
    prep: true,
    transfers: false,
    onboarding: false,
    execution: 'disabled',
    mode,
    flag: 'STRIPE_CONNECT_TEST_PREP=1',
    summary: payment
      ? `Receipt uses display label ${routing?.label || 'platform'} (not a Connected Account). No destination charges execute.`
      : 'Optional server-side test recipient maps and offline destination-charge previews are available.',
    displayLabel: routing?.label || '',
    preview,
    inactive: verifyPrepCapability(env, payment).inactive,
  }
}