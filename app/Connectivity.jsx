'use client'
import { useEffect, useState } from 'react'
import { isBundledClient } from '../lib/client-api.mjs'

export default function Connectivity() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    if (!isBundledClient()) return
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  if (online) return null
  return (
    <div className="bp-offline-banner" role="status">
      You&apos;re offline. Saved work stays on this device until Backpiece reconnects.
    </div>
  )
}