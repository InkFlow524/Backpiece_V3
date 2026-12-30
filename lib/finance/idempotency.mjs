import { check } from './money.mjs'

export function commercialKey(a) {
  const key = a.requestId ?? a.idempotencyKey
  if (key === undefined) return ''
  check(typeof key === 'string' && key.trim() && key.length <= 256, 'Invalid request identifier.')
  return key.trim()
}

export function sameRequest(stored, next) {
  return stored === next
}