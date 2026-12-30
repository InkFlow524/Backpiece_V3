import { isBundledClient } from '../lib/client-api.mjs'
import { hasBridge } from './platform.mjs'

const RETRY_KEY = 'backpiece.financial-retry'

export function loadFinancialRetry() {
  if (!isBundledClient()) return null
  try {
    const raw = localStorage.getItem(RETRY_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function saveFinancialRetry(value) {
  if (!isBundledClient()) return
  if (value) localStorage.setItem(RETRY_KEY, JSON.stringify(value))
  else localStorage.removeItem(RETRY_KEY)
}

async function bridge(action, body = {}) {
  if (!hasBridge()) return null
  return globalThis.window.webkit.messageHandlers.backpiece.postMessage({ action, ...body })
}

export async function readMobileSession() {
  if (!isBundledClient()) return ''
  const reply = await bridge('sessionRead')
  return typeof reply?.token === 'string' ? reply.token : ''
}

export async function storeMobileSession(token) {
  if (!isBundledClient()) return
  await bridge('sessionWrite', { token })
}

export async function clearMobileSession() {
  if (!isBundledClient()) return
  await bridge('sessionClear')
}

export async function mobileAuthHeaders() {
  if (!isBundledClient()) return {}
  const token = await readMobileSession()
  return token ? { Authorization: `Bearer ${token}` } : {}
}