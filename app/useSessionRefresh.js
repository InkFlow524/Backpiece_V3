import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isBundledClient, resolveApiUrl } from '../lib/client-api.mjs'
import {
  browserStorage,
  clearScope,
  isFinancialWrite,
} from '../lib/financial-pending.mjs'
import {
  clearAllFinancialPending,
  clearMobileSession,
  listPending,
  persistUncertain,
  releaseFinancialScope,
  resolveFinancialRequestId,
  retainOnlyAccount,
  storeMobileSession,
  mobileAuthHeaders,
} from './mobile-auth.js'

export default function useSessionRefresh(toast, resetPage) {
  const [snapshot, setSnapshot] = useState(null)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState(null)
  const lane = useRef({ serial: 0 })
  const reconciled = useRef('')
  const viewer = snapshot?.viewer

  async function act(type, fields = {}, onError = toast) {
    const sync = lane.current
    const reading = type === 'open'
    if (!reading && viewer !== sync.viewer) return null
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
    const actor = snapshot?.state?.me
    let scopeType = type
    let scopeFields = fields
    let requestId
    let financialWrite = false
    try {
      const payload = { ...fields, type, actor }
      if (isFinancialWrite(type) && !reading && actor && sync.viewer) {
        requestId = resolveFinancialRequestId(sync.viewer, actor, type, fields)
        payload.requestId = requestId
        scopeType = type
        scopeFields = fields
        financialWrite = true
        sync.retry = { requestId, type, fields }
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
      const stateApplied = financialWrite && response.ok && data?.state
      if (financialWrite && sync.viewer && actor) {
        if (stateApplied) {
          releaseFinancialScope(sync.viewer, actor, scopeType, scopeFields)
          sync.retry = null
        } else if (response.ok) {
          persistUncertain(sync.viewer, actor, scopeType, scopeFields, requestId)
        } else if (response.status >= 500 || response.status === 0) {
          persistUncertain(sync.viewer, actor, scopeType, scopeFields, requestId)
        } else if (
          response.status === 409 &&
          typeof data.error === 'string' &&
          /already processed/i.test(data.error)
        ) {
          releaseFinancialScope(sync.viewer, actor, scopeType, scopeFields)
          sync.retry = null
        } else if (response.status === 429) {
          persistUncertain(sync.viewer, actor, scopeType, scopeFields, requestId)
        }
      }
      if (!response.ok) {
        if (!reading && [401, 409].includes(response.status)) sync.pending = true
        throw Error(data.error || 'Could not load Backpiece.')
      }
      sync.revision = data.revision
      if (data.unchanged) return
      const priorViewer = sync.viewer
      const priorActor = snapshot?.state?.me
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
      if (data.viewer && data.state?.me) retainOnlyAccount(browserStorage(), data.viewer, data.state.me)
      if (data.state?.me && priorActor && priorActor !== data.state.me) sync.retry = null
      setSnapshot({ state: data.state, viewer: data.viewer })
      setError('')
      if (!reading && priorViewer !== data.viewer) sync.channel?.postMessage('session')
      if (data.result?.message) toast(data.result.message)
      return data.result
    } catch (e) {
      if (financialWrite && sync.viewer && actor && request === sync.serial)
        persistUncertain(sync.viewer, actor, scopeType, scopeFields, requestId)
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

  const reconcilePending = useEffectEvent(async (sessionViewer, me) => {
    if (!sessionViewer || !me) return
    const store = browserStorage()
    retainOnlyAccount(store, sessionViewer, me)
    const pending = listPending(store, sessionViewer, me)
    if (!pending.length) {
      setRecovery(null)
      return
    }
    const outcomes = []
    for (const item of pending) {
      const result = await act('client.operationStatus', { requestId: item.requestId, actor: me })
      if (result?.committed) {
        clearScope(store, sessionViewer, me, item.scope)
        outcomes.push({ ...item, status: 'succeeded' })
      } else if (result?.effect === 'failed') {
        clearScope(store, sessionViewer, me, item.scope)
        outcomes.push({ ...item, status: 'failed', paymentStatus: result.paymentStatus })
      } else if (result?.recorded && result?.effect === 'none') {
        outcomes.push({ ...item, status: 'orphan_record' })
      } else {
        outcomes.push({ ...item, status: 'unknown' })
      }
    }
    const succeeded = outcomes.filter((o) => o.status === 'succeeded')
    const failed = outcomes.filter((o) => o.status === 'failed')
    const unknown = outcomes.filter((o) => o.status === 'unknown' || o.status === 'orphan_record')
    if (succeeded.length)
      toast(succeeded.length === 1
        ? 'A previous payment or ledger change was already saved.'
        : `${succeeded.length} previous changes were already saved.`)
    if (failed.length === 1)
      toast('A previous payment was declined or cancelled. Review checkout before trying again.')
    else if (failed.length > 1)
      toast(`${failed.length} previous payments did not succeed. Review checkout before trying again.`)
    setRecovery(unknown.length ? { unknown } : null)
    if (unknown.length === 1)
      toast('One change may not have saved. Retry with the same form or refresh before starting a new payment.')
    else if (unknown.length > 1)
      toast(`${unknown.length} changes may not have saved. Review before paying again.`)
  })

  function refresh() {
    const sync = lane.current
    if (document.hidden || sync.read) return
    act('open', { since: sync.revision }, sync.viewer ? () => {} : setError)
  }
  const wake = useEffectEvent(refresh)
  const reconnect = useEffectEvent(() => {
    const sync = lane.current
    sync.read?.abort()
    sync.read = null
    sync.pending = false
    reconciled.current = ''
    setError('')
    act('open', { since: sync.revision }, setError)
  })
  const invalidate = useEffectEvent(() => {
    const sync = lane.current
    sync.serial++
    sync.read?.abort()
    sync.read = sync.viewer = sync.revision = undefined
    sync.retry = null
    reconciled.current = ''
    clearAllFinancialPending()
    if (isBundledClient()) clearMobileSession()
    sync.writing = sync.pending = false
    setRecovery(null)
    setSnapshot(null)
    resetPage()
    refresh()
  })
  useEffect(() => {
    const key = snapshot?.viewer && snapshot?.state?.me ? `${snapshot.viewer}:${snapshot.state.me}` : ''
    if (!key || reconciled.current === key) return
    reconciled.current = key
    reconcilePending(snapshot.viewer, snapshot.state.me)
  }, [snapshot?.viewer, snapshot?.state?.me])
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
  return { s: snapshot?.state, viewer, error, recovery, act, reconnect, loading: !snapshot?.state && !error }
}