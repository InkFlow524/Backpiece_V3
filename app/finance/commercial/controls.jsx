'use client'
import { useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { useApp } from '../../ui'
import { toCents } from '../../../lib/finance/money.mjs'

export function useAction() {
  const { act } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)
  async function submit(action, fields, done) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const values = typeof fields === 'function' ? fields() : fields
      const key = JSON.stringify([action, values])
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
      const result = await act(`commercial.${action}`, { ...values, requestId: request.current.id }, setError)
      if (result) {
        request.current = null
        done?.(result)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return { submit, busy, error, setError }
}

export const cents = value => toCents(value || '0')
export const dollars = value => (value / 100).toFixed(2)

export function Amount({ label, ...props }) {
  return <label>{label}
    <input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" {...props} />
  </label>
}

export function Save({ state, children, disabled }) {
  return <>
    {state.error && <p className="error" role="alert">{state.error}</p>}
    <button type="submit" className="btn primary" disabled={disabled || state.busy}>
      {state.busy && <LoaderCircle className="spin" size={16} />}{children}
    </button>
  </>
}

export function Description({ title, children, actions }) {
  return <div className="between wrap cm-heading">
    <div><h2>{title}</h2><p className="muted">{children}</p></div>
    {actions}
  </div>
}
