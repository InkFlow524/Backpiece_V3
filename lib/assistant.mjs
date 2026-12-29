import { text, uid } from './common.mjs'
import { canViewProfile } from './privacy.mjs'
import { localTime } from './scheduling/time.mjs'
import { configured, resolvePlan } from './assistant/intent.mjs'
import {
  clientFollowUps,
  openThread,
  priorTurn,
  suggestFollowUps,
} from './assistant/context.mjs'
import { calendarAnswer } from './assistant/calendar.mjs'
import { financeAnswer } from './assistant/finance.mjs'

export { configured, prepareAssistant, resolvePlan } from './assistant/intent.mjs'
export { sanitizedPrior } from './assistant/context.mjs'

/** @deprecated Use resolvePlan */
export function readPlan(a, prior, clientSelected) {
  return resolvePlan(a, prior, clientSelected)
}

export function viewAssistant(s, me) {
  return me.role === 'artist' ? { assistant: { configured: configured() } } : {}
}

export function actAssistant(s, me, a) {
  if (me.role !== 'artist') throw Error('The assistant is available to artists.')
  if (a.type !== 'assistant.ask') throw Error('Unknown assistant action.')
  text(a.question, 400)
  const now = Date.now()
  const zone = text(a.timeZone ?? 'America/Denver', 80)
  try {
    localTime(now, zone)
  } catch {
    throw Error('Choose a valid time zone.')
  }
  const today = localTime(now, zone).date
  const projects = s.projects.filter((p) => p.artist === me.id)
  const clients = new Set(projects.map((p) => p.collector))
  if (a.client && !clients.has(a.client)) throw Error('Choose a client from your projects.')
  const users = new Map(s.users.map((u) => [u.id, u]))
  const name = (id) =>
    canViewProfile(s, me.id, id) ? users.get(id)?.name || 'Former member' : 'Unavailable member'

  const { prior, stale } = priorTurn(s, me, a)
  const thread = openThread(s, me, a, prior)
  const planPrior = thread.capped ? null : prior
  const clientId =
    a.client ||
    (planPrior?.clientScope === 'selected' && planPrior.clientId && clients.has(planPrior.clientId)
      ? planPrior.clientId
      : '')
  const plan = resolvePlan(a, planPrior, !!clientId)
  const report = plan.report || 'unknown'
  const clientScope = clientId ? 'selected' : plan.clientScope === 'selected' ? 'selected' : 'all'
  const clarify =
    plan.clarify === 'chooseClient' && !clientId
      ? 'Choose a client to narrow bookings, reminders or prepaid time.'
      : ''

  if (clarify) {
    const item = {
      id: uid(),
      owner: me.id,
      created: new Date(now).toISOString(),
      question: a.question.trim(),
      mode: plan.mode || 'local',
      report,
      thread: thread.thread,
      turn: thread.turn,
      continued: thread.continued,
      clientScope,
      clientId: clientId || '',
      scope: `As of ${today} · ${zone}`,
      answer: clarify,
      followUps: clientId ? [] : ['Choose a client in the selector, then ask again.'],
      explanation: thread.capped
        ? 'This thread reached its follow-up limit, so a new topic started.'
        : thread.continued
          ? 'Still in the same conversation. Numbers always come from your current records.'
          : '',
    }
    pushHistory(s, me, item)
    return { id: item.id, thread: item.thread }
  }

  const context = {
    s,
    me,
    q: plan.q,
    report,
    plan,
    periodKey: plan.periodKey || planPrior?.periodKey || '',
    projects,
    name,
    client: clientId,
    now,
    zone,
    today,
  }
  const reply =
    calendarAnswer(context) ??
    financeAnswer(context) ?? {
      answer: 'I can help with your business records.',
      explanation:
        'Ask about earnings, expenses, clients or appointments. I can draft reminders for review, but I can’t create artwork, send on my own or change your records.',
      followUps: suggestFollowUps('unknown'),
    }
  if (reply.details?.length > 12) {
    reply.more = reply.details.length - 12
    reply.details = reply.details.slice(0, 12)
  }
  const followUps = [
    ...new Set([
      ...(reply.followUps || []),
      ...suggestFollowUps(report),
      ...(clientScope === 'selected' ? clientFollowUps(report) : []),
    ]),
  ].slice(0, 4)
  const item = {
    id: uid(),
    owner: me.id,
    created: new Date(now).toISOString(),
    question: a.question.trim(),
    mode: plan.mode || 'fallback',
    report,
    periodKey: reply.periodKey || plan.periodKey || planPrior?.periodKey || '',
    thread: thread.thread,
    turn: thread.turn,
    continued: thread.continued,
    clientScope,
    clientId: clientId || '',
    scope: reply.scope || `As of ${today} · ${zone}`,
    followUps,
    ...reply,
  }
  if (thread.capped)
    item.explanation = [item.explanation, 'Started a fresh thread after 8 follow-ups.'].filter(Boolean).join(' ')
  if (stale && !a.reset)
    item.explanation = [item.explanation, 'Earlier context was too old to reuse.'].filter(Boolean).join(' ')
  pushHistory(s, me, item)
  return { id: item.id, thread: item.thread }
}

function pushHistory(s, me, item) {
  s.assistantHistory ??= []
  if (item.thread) {
    for (const row of s.assistantHistory) {
      if (row.owner === me.id && row.thread === item.thread && row.id !== item.id) row.closed = true
    }
  }
  s.assistantHistory.unshift(item)
  let count = 0
  s.assistantHistory = s.assistantHistory.filter((r) => r.owner !== me.id || ++count <= 30)
}