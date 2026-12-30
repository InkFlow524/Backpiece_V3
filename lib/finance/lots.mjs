import { check, prorate } from './money.mjs'

// Lot changes are signed and saved on the event. A reversal restores the
// exact slices originally consumed, even after intervening redemptions.
export function applyLots(lots, event) {
  for (const change of event.lotChanges) {
    const { lot, minutes, amountCents } = change
    if (!lots.has(lot)) {
      check(minutes > 0 && lot === event.id, 'Unknown Hour Bank purchase.')
      lots.set(lot, {
        id: lot,
        project: event.project,
        artist: event.artist,
        client: event.client,
        created: event.created,
        minutes,
        amountCents,
        rateCents: prorate(amountCents, 60, minutes),
        remainingMinutes: 0,
        remainingCents: 0,
      })
    }
    const balance = lots.get(lot)
    balance.remainingMinutes += minutes
    balance.remainingCents += amountCents
    check(
      balance.remainingMinutes >= 0 && balance.remainingMinutes <= balance.minutes &&
        balance.remainingCents >= 0 && balance.remainingCents <= balance.amountCents,
      'Resolve Hour Bank usage before reversing this purchase.',
    )
  }
}

export function drawLots(lots, minutes) {
  const changes = []
  for (const lot of lots.values()) {
    if (!minutes) break
    if (!lot.remainingMinutes) continue
    const used = Math.min(minutes, lot.remainingMinutes)
    // Round the cumulative redemption, not each minute. Release any
    // remaining penny on the last minute, also after out-of-order reversals.
    const remaining = lot.remainingMinutes - used
    const target = prorate(lot.amountCents, lot.minutes - remaining, lot.minutes)
    const value = Math.max(0, Math.min(lot.remainingCents, target - (lot.amountCents - lot.remainingCents)))
    changes.push({ lot: lot.id, minutes: -used, amountCents: -value })
    minutes -= used
  }
  check(!minutes, 'Not enough hours in this project’s Hour Bank.')
  return changes
}
