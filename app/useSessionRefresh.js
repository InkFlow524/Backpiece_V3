import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isBundledClient, resolveApiUrl } from '../lib/client-api.mjs'
import {
  clearMobileSession,
  loadFinancialRetry,
  mobileAuthHeaders,
  saveFinancialRetry,
  storeMobileSession,
} from './mobile-auth.js'

// One request lane for the existing API. Reads are disposable; writes are
// never cancelled or replayed. Keep all viewer data and retry IDs in memory.
export default function useSessionRefresh(toast, resetPage) {
  const [snapshot, setSnapshot] = useState(null)
  const [error, setError] = useState('')
  const lane = useRef({ serial: 0, retry: loadFinancialRetry() })
  const viewer = snapshot?.viewer

  async function act(type, fields = {}, onError = toast) {
    const sync = lane.current
    const reading = type === 'open'
    if (!reading && viewer !== sync.viewer) return null // work from an unmounted account
    if (sync.writing) {
      if (reading) sync.pending = true
      else onError('Please wait for your last change to save.')
      return null
    }
    sync.read?.abort()
    const request = ++sync.serial
    const controller = reading ? new AbortController() : null
    const timeout = reading ? setTimeout(() => controller.abort(), 15000) : null
    sync.read = controller
    sync.writing = !reading
    try {
      const payload = { ...fields, type, actor: snapshot?.state.me }
      // Reuse the same ID when retrying an ambiguous response, not for a new sale.
      // Keep this in memory only and exclude credentials and files.
      if (/^(project|finance|schedule|stripe)\./.test(type) && !payload.requestId) {
        const fingerprint = JSON.stringify(payload)
        if (sync.retry?.fingerprint !== fingerprint) {
          sync.retry = { fingerprint, requestId: crypto.randomUUID() }
          saveFinancialRetry(sync.retry)
        }
        payload.requestId = sync.retry.requestId
      }
      const response = await fetch(resolveApiUrl('/api'), {
        method: 'POST',
        signal: controller?.signal,
        credentials: isBundledClient() ? 'omit' : 'same-origin',
        headers: {
          'X-Backpiece': '1',
          ...(await mobileAuthHeaders()),
          ...(isBundledClient() ? { 'X-Backpiece-Client': 'mobile' } : {}),
          ...(!reading && viewer ? { 'X-Backpiece-Viewer': viewer } : {}),
          ...(type === 'upload' ? {} : { 'Content-Type': 'application/json' }),
        },
        body: type === 'upload' ? fields : JSON.stringify(payload),
      })
      const data = await response.json()
      if (request !== sync.serial) return null
      if (!reading && response.status < 500) {
        sync.retry = null
        saveFinancialRetry(null)
      }
      if (!response.ok) {
        if (!reading && [401, 409].includes(response.status)) sync.pending = true
        throw Error(data.error || 'Could not load Backpiece.')
      }
      sync.revision = data.revision
      if (data.unchanged) return
      const priorViewer = sync.viewer
      if (priorViewer && data.viewer && priorViewer !== data.viewer) {
        sync.retry = null
        resetPage()
        if (!reading) sync.channel?.postMessage('session')
      }
      sync.viewer = data.viewer
      if (isBundledClient()) {
        if (data.mobileSession) await storeMobileSession(data.mobileSession)
        if (data.mobileRevoke) await clearMobileSession()
      }
      setSnapshot({ state: data.state, viewer: data.viewer })
      setError('')
      if (!reading && priorViewer !== data.viewer) sync.channel?.postMessage('session')
      if (data.result.message) toast(data.result.message)
      return data.result
    } catch (e) {
      if (request === sync.serial) onError(e.message || 'Check your connection and try again.')
      return null
    } finally {
      clearTimeout(timeout)
      if (reading && sync.read === controller) sync.read = null
      if (!reading) {
        sync.writing = false
        if (sync.pending) {
          sync.pending = false
          refresh()
        }
      }
    }
  }

  function refresh() {
    const sync = lane.current
    if (document.hidden || sync.read) return
    act('open', { since: sync.revision }, sync.viewer ? () => {} : setError)
  }
  const wake = useEffectEvent(refresh)
  const invalidate = useEffectEvent(() => {
    // Another tab replaced the cookies. Clear even a hidden tab immediately;
    // a late response from its previous session must not restore that account.
    const sync = lane.current
    sync.serial++
    sync.read?.abort()
    sync.read = sync.viewer = sync.revision = undefined
    sync.retry = null
    saveFinancialRetry(null)
    if (isBundledClient()) clearMobileSession()
    sync.writing = sync.pending = false
    setSnapshot(null)
    resetPage()
    refresh()
  })
  useEffect(() => {
    const sync = lane.current
    if ('BroadcastChannel' in window) {
      sync.channel = new BroadcastChannel('backpiece-session')
      sync.channel.onmessage = invalidate
    }
    wake()
    const interval = setInterval(wake, 8000)
    const events = ['focus', 'pageshow', 'online']
    for (const event of events) window.addEventListener(event, wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      sync.channel?.close()
      clearInterval(interval)
      for (const event of events) window.removeEventListener(event, wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  return { s: snapshot?.state, viewer, error, act }
}
