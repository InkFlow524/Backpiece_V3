'use client'
import { RefreshCw, WifiOff } from 'lucide-react'
import { useApp } from './context.jsx'
import { isBundledClient } from '../lib/client-api.mjs'

export default function SessionBanner() {
  const { recovery, reconnect } = useApp()
  const unknown = Array.isArray(recovery)
    ? recovery.filter((item) => item.status === 'unknown').length
    : 0
  if (!unknown) return null
  return (
    <div className="bp-session-banner stack" role="status">
      <p>
        {unknown === 1
          ? 'One payment or ledger change may not have finished saving.'
          : `${unknown} changes may not have finished saving.`}
        {isBundledClient()
          ? ' Stay on this screen and reconnect, then retry the same form — do not start a new checkout yet.'
          : ' Refresh, then retry the same form before starting a new payment.'}
      </p>
      <button type="button" className="btn small" onClick={() => reconnect?.()}>
        <RefreshCw size={16} />
        Reconnect now
      </button>
    </div>
  )
}

export function OfflineBanner() {
  const { reconnect } = useApp()
  if (typeof navigator !== 'undefined' && navigator.onLine !== false) return null
  if (!isBundledClient()) return null
  return (
    <div className="bp-offline-banner stack" role="status">
      <p className="row"><WifiOff size={16} />You&apos;re offline. Unsaved checkout steps stay on this device.</p>
      <button type="button" className="btn small ghost" onClick={() => reconnect?.()}>
        Try again when online
      </button>
    </div>
  )
}