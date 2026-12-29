// All arithmetic after the input boundary is in integer cents. In particular,
// never use parseFloat(value) * 100 for user-entered amounts.
export function check(condition, message) {
  if (!condition) throw new Error(message)
}

export function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, `Enter valid whole ${name}.`)
  return value
}

export function toCents(dollars) {
  check(['number', 'string'].includes(typeof dollars), 'Enter a dollar amount.')
  // Decimal keypads can submit ".05" without a leading zero.
  const normalized = String(dollars).trim().replace(/^\./, '0.')
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(normalized)
  check(parts, 'Enter a dollar amount with at most two decimal places.')
  const value = Number(parts[2] + (parts[3] || '').padEnd(2, '0'))
  return integer(value, 'cents') * (parts[1] ? -1 : 1)
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export function formatCents(cents) {
  return usd.format(integer(cents, 'cents', Number.MIN_SAFE_INTEGER) / 100)
}

// Exact half-up proration, including when the intermediate product could
// exceed Number.MAX_SAFE_INTEGER. No BigInts are stored in JSON.
export function prorate(cents, units, total) {
  const numerator = BigInt(integer(cents, 'cents')) * BigInt(integer(units, 'units'))
  const denominator = BigInt(integer(total, 'units', 1))
  return integer(Number((numerator + denominator / 2n) / denominator), 'cents')
}
