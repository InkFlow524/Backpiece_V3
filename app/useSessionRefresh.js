import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { isBundledClient, resolveApiUrl } from '../lib/client-api.mjs'
import {
  beginFinancialWrite,
  browserStorage,
  clearScope,
  isFinancialWrite,
  listPending,
  operationScope,
  recoveryAccount,
  sameFinancialScope,
} from '../lib/financial-pending.mjs'
import {
  clearMobileSession,
  storeMobileSession,
  mobileAuthHeaders,
} from './mobile-auth.js'

export default function useSessionRefresh(toast, resetPage, confirmSeparate) {
  const [snapshot, setSnapshot] = useState(null)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState([])
  const [check, setCheck] = useState(0)
  const lane = useRef({ serial: 0, generation: 0 })
  const viewer = snapshot?.viewer
  const actor = snapshot?.state?.me
  const account = snapshot?.account

  async function act(type, fields = {}, onError = toast, { checkUnchanged = false } = {}) {
    const sync = lane.current
    const reading = type === 'open'
    const lookup = type === 'client.operationStatus'
    if (!reading && viewer !== sync.viewer) return null
    if (sync.writing) {
      if (reading) sync.pending = true
      else onError('Please wait for your last change to save.')
      return null
    }
    sync.read?.abort()
    const request = ++sync.serial
    const generationAtStart = reading ? sync.generation : null
    const controller = reading || lookup ? new AbortController() : null
    const timeout = controller ? setTimeout(() => controller.abort(), 15000) : null
    sync.read = controller
    sync.writing = !reading
    let write
    try {
      const payload = { ...fields, type, actor }
      if (isFinancialWrite(type)) {
        if (!account || !actor || !viewer) throw Error('Device storage unavailable. Refresh before submitting a financial change.')
        const store = browserStorage()
        const scope = operationScope(type, fields)
        const conflicts = listPending(store, account, actor).filter(item => sameFinancialScope(item, scope))
        if (conflicts.length && !fields.newFinancialOperation) {
          const pending = conflicts.some(slot => !recovery.some(item =>
            item.requestId === slot.requestId && ['succeeded', 'partial_refund'].includes(item.status)))
          const choice = await confirmSeparate?.({ pending })
          if (sync.serial !== request || viewer !== sync.viewer) return null
          if (choice !== 'new') {
            if (choice === 'refresh') sync.pending = true
            if (!confirmSeparate) onError('Review the previous change before starting a separate one.')
            return null
          }
        }
        delete payload.newFinancialOperation
        write = beginFinancialWrite(store, account, actor, scope)
        payload.requestId = write.requestId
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
      let data
      try {
        data = await response.json()
      } catch {
        data = {}
      }
      if (request !== sync.serial) return null
      if (reading && generationAtStart !== sync.generation) return null
      if (!response.ok) {
        if (write && [400, 403, 413].includes(response.status) && data?.error &&
            !/already processed|identifier is already in use/i.test(data.error)) {
          clearScope(browserStorage(), account, actor, write.scope)
          write = null
        }
        if (!reading && !lookup && [401, 409].includes(response.status)) sync.pending = true
        throw Error(data?.error || 'Could not load Backpiece.')
      }
      if (reading && data?.unchanged) {
        if (generationAtStart !== sync.generation) return null
        sync.revision = data.revision
        // An unchanged projection says nothing about a failed ID lookup.
        if (!fields.since || checkUnchanged) setCheck(n => n + 1)
        return
      }
      if (!data?.state?.me || !data.viewer || ((write || lookup) &&
          (data.viewer !== viewer || data.state.me !== actor || !data.result)))
        throw Error('Incomplete response. Refresh to check the result.')
      if (write) {
        if (['processing', 'reserved', 'refunding'].includes(data.result.status)) {
          const item = { ...write, status: 'pending', paymentStatus: data.result.status }
          setRecovery(items => [...items, item])
        } else {
          clearScope(browserStorage(), account, actor, write.scope)
        }
        write = null
      }
      sync.revision = data.revision
      if (!reading) sync.generation++
      const priorViewer = sync.viewer
      if (priorViewer && data.viewer && priorViewer !== data.viewer) {
        setRecovery([])
        resetPage()
        if (!reading) sync.channel?.postMessage('session')
      }
      sync.viewer = data.viewer
      if (isBundledClient()) {
        if (data.mobileSession) await storeMobileSession(data.mobileSession)
        if (data.mobileRevoke) await clearMobileSession()
      }
      let nextAccount
      try {
        nextAccount = recoveryAccount(browserStorage(), data.viewer, data.state)
      } catch {
        // Don't block sign-in or ordinary reads if storage is disabled.
      }
      const next = { state: data.state, viewer: data.viewer, account: nextAccount }
      if (isBundledClient()) flushSync(() => setSnapshot(next))
      else setSnapshot(next)
      if (reading || ['stripe.confirm', 'stripe.cancel', 'stripe.reconcile'].includes(type))
        setCheck(n => n + 1)
      setError('')
      if (!reading && priorViewer !== data.viewer) sync.channel?.postMessage('session')
      if (data.result?.message) toast(data.result.message)
      return data.result
    } catch (e) {
      if (write && request === sync.serial)
        setRecovery(items => [...items, { ...write, status: 'unknown' }])
      if (request === sync.serial) onError(e.message || 'Check your connection and try again.')
      return null
    } finally {
      clearTimeout(timeout)
      if (sync.read === controller) sync.read = null
      if (!reading && request === sync.serial) {
        sync.writing = false
        if (sync.pending) {
          sync.pending = false
          refresh(true)
        } else if (isBundledClient() && viewer !== sync.viewer) {
          // flushSync ran the returning viewer's effect while the login was
          // still writing. Check that account once after releasing the lane.
          setCheck(n => n + 1)
        }
      }
    }
  }

  const reconcilePending = useEffectEvent(async () => {
    if (!viewer || !account || !actor) return
    const store = browserStorage()
    for (const item of listPending(store, account, actor)) {
      const sync = lane.current
      if (viewer !== sync.viewer || sync.writing) return
      const result = await act('client.operationStatus', { requestId: item.requestId }, () => {})
      if (viewer !== sync.viewer) return
      const status = result?.committed ? 'succeeded'
        : ['failed', 'refunded', 'partial_refund', 'pending'].includes(result?.effect) ? result.effect : 'unknown'
      const outcome = { ...item, status, kind: result?.kind, paymentStatus: result?.paymentStatus }
      if (status === 'failed' || status === 'refunded') clearScope(store, account, actor, item.scope)
      setRecovery(items => [...items.filter(i => i.requestId !== item.requestId), outcome])
    }
  })

  function refresh(force = false) {
    const sync = lane.current
    if (document.hidden || sync.read || sync.writing) return
    act('open', force ? {} : { since: sync.revision }, sync.viewer ? () => {} : setError)
  }
  const wake = useEffectEvent(event => {
    if (!lane.current.writing)
      refresh(!!event && recovery.some(item => ['pending', 'unknown'].includes(item.status)))
  })
  const reconnect = useEffectEvent(() => {
    const sync = lane.current
    sync.read?.abort()
    sync.read = null
    sync.pending = false
    setError('')
    act('open', { since: sync.revision }, setError, { checkUnchanged: true })
  })
  const invalidate = useEffectEvent(() => {
    const sync = lane.current
    sync.serial++
    sync.generation++
    sync.read?.abort()
    sync.read = sync.viewer = sync.revision = undefined
    if (isBundledClient()) clearMobileSession()
    sync.writing = sync.pending = false
    setRecovery([])
    setSnapshot(null)
    resetPage()
    refresh()
  })
  useEffect(() => {
    reconcilePending()
  }, [viewer, actor, account, check])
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
      sync.serial++
      sync.read?.abort()
      sync.read = sync.viewer = undefined
      sync.channel?.close()
      clearInterval(interval)
      for (const event of events) window.removeEventListener(event, wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  function acknowledge(requestId) {
    const reviewed = recovery.find(item => item.requestId === requestId)
    if (!reviewed || ['pending', 'unknown'].includes(reviewed.status)) return
    clearScope(browserStorage(), account, actor, reviewed.scope)
    setRecovery(items => items.filter(item => item.requestId !== requestId))
  }
  return { s: snapshot?.state, viewer, error, recovery, acknowledge, act, reconnect, loading: !snapshot?.state && !error }
}