'use client'

import { useEffect, useRef, useState } from 'react'
import { Modal } from './ui'

const labels = {
  'stripe.pay': 'Checkout', 'stripe.retry': 'Checkout', 'stripe.confirm': 'Confirmation',
  'stripe.refund': 'Refund', 'stripe.cancel': 'Cancellation', 'stripe.release': 'Inventory return',
  'project.offer': 'Hour Bank offer', 'project.session': 'Session', 'project.collect': 'Collection',
  'commercial.expense': 'Expense', 'commercial.document': 'Document', 'commercial.settle': 'Settlement',
  'commercial.agreement': 'Agreement', 'commercial.grant': 'Sharing change',
}

function outcome(item) {
  if (item.status === 'pending') return item.paymentStatus === 'reserved'
    ? 'Reserved, not paid. Review in Payments.' : 'Awaiting verification. Check Payments before submitting again.'
  if (item.status === 'refunded') return 'Fully refunded.'
  if (item.status === 'partial_refund') return 'Partially refunded.'
  if (item.status === 'failed') return item.kind === 'refund' ? 'Refund failed.' : 'Declined, cancelled or expired. No payment taken.'
  if (item.status === 'succeeded') return item.kind === 'refund' ? 'Refund confirmed.' : 'Already saved.'
  return 'Not confirmed. It could still go through. Check status before submitting again.'
}

export function FinancialRecovery({ items, acknowledge, refresh }) {
  const [checking, setChecking] = useState(false)
  if (!items.length) return null
  return <section className="panel stack" aria-label="Financial activity" aria-live="polite">
    {items.map(item => (
      <div className="between wrap" key={item.requestId}>
        <div>
          <strong>{labels[item.scope.split('|')[1]] || 'Ledger change'} · {item.requestId.slice(0, 8)}</strong>
          <p>{outcome(item)}</p>
        </div>
        {!['pending', 'unknown'].includes(item.status) &&
          <button className="btn small ghost" onClick={() => acknowledge(item.requestId)}>Reviewed</button>}
      </div>
    ))}
    {items.some(item => ['pending', 'unknown'].includes(item.status)) &&
      <button className="btn small" disabled={checking} onClick={async () => {
        setChecking(true)
        try { await refresh() } finally { setChecking(false) }
      }}>{checking ? 'Checking…' : 'Check status'}</button>}
  </section>
}

// Only the current submitter can authorize a separate write. No payload is
// retained in the dialog or recovered from storage.
export function useFinancialDecision() {
  const [question, setQuestion] = useState(null)
  const answer = useRef(null)
  function decide(choice) {
    answer.current?.(choice)
    answer.current = null
    setQuestion(null)
  }
  useEffect(() => () => answer.current?.('cancel'), [])
  function ask(details) {
    return new Promise(resolve => {
      answer.current = resolve
      setQuestion(details)
    })
  }
  const dialog = question && (
    <Modal title="Separate transaction?" onClose={() => decide('cancel')}>
      <div className="stack">
        <p>{question.pending ? 'A similar change is unconfirmed and may still go through.'
          : 'A similar change was already saved.'} Submitting this form as new could count both. Do not continue if you meant to retry.</p>
        {question.pending && <button className="btn primary" onClick={() => decide('refresh')}>Check status instead</button>}
        <button className="btn" onClick={() => decide('cancel')}>Go back</button>
        <button className="btn ghost" onClick={() => decide('new')}>Submit as a separate transaction</button>
      </div>
    </Modal>
  )
  return { ask, dialog, cancel: () => decide('cancel') }
}
