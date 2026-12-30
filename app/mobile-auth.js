import { isBundledClient } from '../lib/client-api.mjs'
import { hasBridge } from './platform.mjs'
import {
  allocateRequestId,
  browserStorage,
  clearAccount,
  clearAll,
  clearScope,
  financialChannel,
  listPending,
  markUncertain,
  operationScope,
  purgeLegacyFinancialRetry,
  retainOnlyAccount,
} from '../lib/financial-pending.mjs'

export {
  allocateRequestId,
  clearAccount,
  clearScope,
  financialChannel,
  listPending,
  markUncertain,
  operationScope,
  purgeLegacyFinancialRetry,
  retainOnlyAccount,
}

function storage() {
  return browserStorage()
}

export function resolveFinancialRequestId(viewer, actor, type, fields) {
  if (!viewer || !actor) return fields.requestId
  if (fields.requestId) return fields.requestId
  if (fields.newFinancialOperation) {
    clearScope(storage(), viewer, actor, operationScope(type, fields))
    const { newFinancialOperation: _, ...rest } = fields
    return allocateRequestId(storage(), viewer, actor, operationScope(type, rest))
  }
  return allocateRequestId(storage(), viewer, actor, operationScope(type, fields))
}

export function persistUncertain(viewer, actor, type, fields, requestId) {
  markUncertain(storage(), viewer, actor, operationScope(type, fields), requestId)
}

export function releaseFinancialScope(viewer, actor, type, fields) {
  clearScope(storage(), viewer, actor, operationScope(type, fields))
}

export function clearAllFinancialPending() {
  clearAll(storage())
}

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