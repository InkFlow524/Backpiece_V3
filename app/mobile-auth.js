import { isBundledClient } from '../lib/client-api.mjs'
import { hasBridge } from './platform.mjs'

let memoryToken = ''

async function bridge(action, body = {}) {
  if (!hasBridge()) return null
  try {
    return await globalThis.window.webkit.messageHandlers.backpiece.postMessage({ action, ...body })
  } catch {
    return null
  }
}

export async function readMobileSession() {
  if (!isBundledClient()) return ''
  const reply = await bridge('sessionRead')
  const token = typeof reply?.token === 'string' ? reply.token : ''
  return token || memoryToken
}

export async function storeMobileSession(token) {
  if (!isBundledClient()) return
  memoryToken = token
  const reply = await bridge('sessionWrite', { token })
  if (reply?.ok !== true && token) memoryToken = token
}

export async function clearMobileSession() {
  if (!isBundledClient()) return
  memoryToken = ''
  await bridge('sessionClear')
}

export async function mobileAuthHeaders() {
  if (!isBundledClient()) return {}
  const token = await readMobileSession()
  return token ? { Authorization: `Bearer ${token}` } : {}
}