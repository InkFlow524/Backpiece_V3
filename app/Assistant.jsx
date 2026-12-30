'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Feather,
  LoaderCircle,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react'
import { Avatar, useApp } from './ui'
import './assistant.css'

const suggestions = {
  Popular: [
    'How much did I earn last month?',
    'Who is booked tomorrow?',
    'Draft a reminder for my next appointment.',
    'What admin is unfinished?',
  ],
  Money: [
    'What was my take-home last month?',
    'How much did I spend on supplies this quarter?',
    'What’s my effective hourly rate this month?',
    'Compare this month with last month.',
    'How much studio commission is due?',
    'Any unusual expenses this month?',
  ],
  Clients: [
    'Which clients owe me money?',
    'How much prepaid time do I owe?',
    'Which clients have no next appointment?',
    'Which projects haven’t had a session in 60 days?',
  ],
  Calendar: [
    'Draft reminders for tomorrow.',
    'Where are my scheduling gaps?',
    'How much revenue is booked for next month?',
  ],
}
const stamp = (value) =>
  new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })

function Draft({ item, draft }) {
  const { s, act } = useApp()
  const [text, setText] = useState(draft.text)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const recipient = s.users.find((u) => u.id === draft.client)
  async function review(approve) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const payload = { id: item.id, draft: draft.id }
      if (approve) await act('business.approve', { ...payload, text, approved: true }, setError)
      else await act('business.discard', payload, setError)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ask-draft stack">
      <div className="row">
        <Avatar user={recipient} />
        <div>
          <strong>{recipient?.name || 'Former member'}</strong>
          <small>{stamp(draft.start)}</small>
        </div>
      </div>
      {draft.status === 'pending' ? (
        <>
          <label>
            Message to client
            <textarea
              rows={5}
              maxLength={2000}
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row wrap">
            <button
              className="btn primary"
              disabled={busy || !text.trim() || !recipient || recipient.unavailable}
              onClick={() => review(true)}
            >
              <Send size={16} /> Approve & send
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => review(false)}>
              <X size={16} /> Discard
            </button>
          </div>
        </>
      ) : draft.status === 'sent' ? (
        <>
          <p className="ask-copy">{draft.text}</p>
          <small>
            <Check size={15} /> Sent at {stamp(draft.sent)}
          </small>
        </>
      ) : (
        <small>Draft discarded</small>
      )}
    </div>
  )
}

function Answer({ item, ask, busy }) {
  const { go } = useApp()
  return (
    <div className="ask-body stack">
      <div>
        <small className="ask-source">
          {item.mode === 'model'
            ? 'AI-assisted'
            : item.mode === 'context'
              ? 'Contextual follow-up'
              : item.mode === 'local'
                ? 'Local rules'
                : 'Local fallback'}
          {item.scope && ` · ${item.scope}`}
        </small>
        <h3 className={item.mode ? 'ask-result' : 'ask-copy'}>{item.answer}</h3>
      </div>
      {!!item.details?.length && (
        <dl>
          {item.details.map(([label, value], i) => (
            <div key={i}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {item.more > 0 && <small>+ {item.more} more in your records</small>}
      {item.explanation && <p className="muted">{item.explanation}</p>}
      {!!item.followUps?.length && (
        <div className="ask-followups" role="group" aria-label="Suggested follow-ups">
          {item.followUps.map((prompt) => (
            <button className="ask-chip" key={prompt} type="button" onClick={() => ask(prompt)} disabled={busy}>
              {prompt}
            </button>
          ))}
        </div>
      )}
      {item.drafts?.map((draft) => (
        <Draft key={draft.id} item={item} draft={draft} />
      ))}
      {item.route && (
        <button className="text-link" onClick={() => go(item.route)}>
          Open {item.source} <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  )
}

function Suggestions({ ask, busy }) {
  const [group, setGroup] = useState('Popular')
  return (
    <section className="panel ask-suggestions">
      <h3>Quick questions</h3>
      <div className="ask-groups" role="group" aria-label="Question topics">
        {Object.keys(suggestions).map((label) => (
          <button key={label} aria-pressed={group === label} onClick={() => setGroup(label)}>
            {label}
          </button>
        ))}
      </div>
      {suggestions[group].map((question) => (
        <button className="ask-prompt between" key={question} onClick={() => ask(question)} disabled={busy}>
          {question} <ArrowUpRight size={16} />
        </button>
      ))}
    </section>
  )
}

export default function Assistant() {
  const { s, act } = useApp()
  const [question, setQuestion] = useState('')
  const [client, setClient] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [focus, setFocus] = useState('')
  const [thread, setThread] = useState('')
  const [freshTopic, setFreshTopic] = useState(false)
  const latest = useRef(null)
  const { history, clients } = s.business
  const [item, ...older] = history
  const configured = s.assistant?.configured
  useEffect(() => {
    if (focus && focus === item?.id) {
      latest.current?.focus({ preventScroll: true })
      latest.current?.scrollIntoView({ block: 'nearest' })
      setFocus('')
    }
  }, [focus, item?.id])
  async function ask(value, { reset = false } = {}) {
    if (!value.trim() || busy) return
    const topicReset = reset || freshTopic
    if (freshTopic) setFreshTopic(false)
    setBusy(true)
    setError('')
    try {
      const result = await act(
        'assistant.ask',
        {
          question: value,
          client,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(topicReset ? { reset: true } : thread ? { thread } : {}),
        },
        setError,
      )
      if (result) {
        setFocus(result.id)
        setThread(result.thread || '')
        if (value === question) setQuestion('')
      }
    } finally {
      setBusy(false)
    }
  }
  function startFresh() {
    setFreshTopic(true)
    setThread('')
    setQuestion('')
    setError('')
  }
  return (
    <div className="ask-root">
      <section className="panel stack ask-compose">
        <div className="row wrap between">
          <h2>Ask about your work</h2>
          <div className="row wrap">
            {(thread || freshTopic) && (
              <button className="btn ghost compact" type="button" disabled={busy} onClick={startFresh}>
                New topic
              </button>
            )}
            <small className="row ask-mode">
              <Feather size={14} /> {configured ? 'AI-assisted' : 'Local fallback'}
            </small>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            ask(question)
          }}
        >
          <textarea
            aria-label="Ask the assistant"
            rows={2}
            maxLength={400}
            value={question}
            disabled={busy}
            placeholder="How much did I earn last month?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                ask(question)
              }
            }}
          />
          <div className="between">
            <select
              aria-label="Client for bookings, drafts and prepaid time"
              value={client}
              onChange={(e) => setClient(e.target.value)}
              disabled={busy}
            >
              <option value="">All clients</option>
              {clients
                .filter((c) => c.projects?.length)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {s.users.find((u) => u.id === c.id)?.name || 'Former member'}
                  </option>
                ))}
            </select>
            <button className="btn primary" disabled={busy || !question.trim()}>
              {busy ? <LoaderCircle className="spin" size={17} /> : <ArrowUp size={17} />} Ask
            </button>
          </div>
        </form>
        {client && <small>Client filter applies to bookings, reminders and prepaid time only.</small>}
        <p className="ask-privacy row">
          <ShieldCheck size={17} />
          {configured
            ? 'AI sees only approved keywords. Your records stay here.'
            : 'Local rules use your records. No AI service connected.'}{' '}
          Every message needs your approval.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy && <small role="status">Checking your records…</small>}
      </section>
      {item && (
        <section className="panel stack ask-latest" tabIndex={-1} ref={latest} aria-label="Latest answer">
          <header>
            <h3>{item.question}</h3>
            <small>{stamp(item.created)}</small>
          </header>
          <Answer item={item} ask={ask} busy={busy} />
        </section>
      )}
      <Suggestions ask={ask} busy={busy} />
      {!!older.length && (
        <section className="ask-history">
          <h3>Earlier answers</h3>
          {older.map((entry) => (
            <details key={entry.id}>
              <summary className="between">
                <span>
                  {entry.question}
                  <small>
                    {stamp(entry.created)}
                    {entry.drafts?.some((d) => d.status === 'pending') && ' · Review draft'}
                  </small>
                </span>
                <ChevronDown size={18} />
              </summary>
              <Answer item={entry} ask={ask} busy={busy} />
            </details>
          ))}
        </section>
      )}
    </div>
  )
}
