'use client'
import { useEffect, useState } from 'react'
import { useApp } from './ui'

const bridge = () => typeof window !== 'undefined' && window.webkit?.messageHandlers?.backpiece
const destination = ({ token, topic, environment }) => ({ token, topic, environment })

async function disable() {
  try { await bridge().postMessage({ action: 'pushDisable' }) } catch {}
}

// This is only a teardown marker, not a credential or an authorization source.
// It survives a keyed provider remount; nothing is saved to browser storage.
let previous

export function ApplePushSync() {
  const { s, me, act } = useApp()
  const actor = s.demo ? null : String(me.id)
  const viewer = s.viewer ?? null
  const { ready, devices } = s.notificationCenter?.apple || {}
  const deviceId = devices?.find(d => d.current)?.id
  useEffect(() => {
    const handler = bridge()
    if (!handler) return
    const revoked = previous && (previous.actor !== actor || previous.viewer !== viewer ||
      (previous.deviceId && previous.deviceId !== deviceId))
    previous = actor ? { actor, viewer, deviceId } : null
    const teardown = revoked ? disable() : null
    if (!actor || !ready) return
    let active = true
    let generation = 0
    async function sync() {
      const request = ++generation
      try {
        await teardown
        if (!active) return
        const status = await handler.postMessage({ action: 'pushStatus', actor })
        // Status can only refresh a binding returned by the server for this
        // exact session. Never create consent from the OS permission alone.
        if (!active || request !== generation || !deviceId || !status?.ok) return
        if (status.enabled === false) {
          await act('notifications.unsubscribe', { channel: 'apns', deviceId }, () => {})
        } else if (status.enabled && status.token) {
          await act('notifications.apnsRefresh', { deviceId, device: destination(status) }, () => {})
        }
      } catch {
        // Native status can be temporarily unavailable; never prompt or log it.
      }
    }
    sync()
    window.addEventListener('backpiece-push-change', sync)
    return () => {
      active = false
      window.removeEventListener('backpiece-push-change', sync)
    }
  }, [actor, viewer, ready, deviceId])
  return null
}

export function AppleDevices({ disabled }) {
  const { s, me, act } = useApp()
  const apple = s.notificationCenter.apple
  const [consent, confirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  if (s.demo || !apple) return null
  const canConnect = apple.ready && bridge() && !apple.devices.some(device => device.current)
  if (!canConnect && !apple.devices.length) return null

  async function connect() {
    if (!consent || busy || disabled) return
    setBusy(true)
    fail('')
    try {
      const result = await bridge().postMessage({ action: 'pushEnable', actor: String(me.id) })
      if (result?.cancelled) return
      if (!result?.ok || !result.token) throw Error()
      const saved = await act('notifications.apnsEnable', { consent: true, device: destination(result) }, fail)
      if (!saved) await disable()
      else confirm(false)
    } catch {
      fail('Could not enable notifications. Check your Apple notification permissions and try again.')
    } finally {
      setBusy(false)
    }
  }
  async function remove(deviceId) {
    setBusy(true)
    fail('')
    await act('notifications.unsubscribe', { channel: 'apns', deviceId }, fail)
    setBusy(false)
  }
  return <section className="panel stack">
    <h3>Apple notifications</h3>
    <small>Device changes take effect immediately. Alerts use your saved topics and quiet hours. Signing out disconnects this device.</small>
    {apple.devices.map((device, i) => (
      <div className="between wrap" key={device.id}>
        <span>{device.current ? 'This device' : `Apple device ${i + 1}`}
          <small> · Added {new Date(device.created).toLocaleDateString()}</small></span>
        <button type="button" className="text-link" disabled={disabled || busy}
          onClick={() => remove(device.id)}>Disconnect</button>
      </div>
    ))}
    {canConnect && <>
      <label className="check">
        <input type="checkbox" checked={consent} disabled={disabled || busy} onChange={e => confirm(e.target.checked)} />
        I agree to receive Backpiece notifications on this Apple device.
      </label>
      <button type="button" className="btn ghost" disabled={!consent || disabled || busy}
        onClick={connect}>Enable on this device</button>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>
}
