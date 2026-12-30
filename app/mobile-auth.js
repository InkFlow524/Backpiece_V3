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