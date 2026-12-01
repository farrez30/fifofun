import { monthPace } from './pace'

/**
 * The one answer the home screen opens with: how much can be spent per day
 * for the rest of the month without breaking the budget.
 *
 * Bigint throughout. `perDay` is null when it would mean nothing: the month on
 * screen is not the current one (a past month has no "rest of the month"), no
 * budget exists to spend against, or the budget is already gone. `used` is the
 * share of the budget already spent, 0 to 100, for the ring; it is clamped so
 * an overrun draws a full ring instead of a broken one.
 */
export interface Kokpit {
  /** Budget minus actual. Negative means the month has overrun. */
  remaining: bigint
  /** Days left including today, or null outside the current month. */
  daysLeft: number | null
  /** What may be spent each remaining day, or null where it means nothing. */
  perDay: bigint | null
  used: number
  state: 'none' | 'ok' | 'over'
}

export function buildKokpit(
  period: string,
  totalBudget: bigint,
  totalActual: bigint,
  now: Date,
): Kokpit {
  if (totalBudget <= 0n) {
    return { remaining: 0n, daysLeft: null, perDay: null, used: 0, state: 'none' }
  }

  const remaining = totalBudget - totalActual
  const used = Math.min(100, Math.max(0, Number((totalActual * 10_000n) / totalBudget) / 100))
  const pace = monthPace(period, now)
  const daysLeft = pace ? pace.days - pace.day + 1 : null

  if (remaining < 0n) return { remaining, daysLeft, perDay: null, used, state: 'over' }

  return {
    remaining,
    daysLeft,
    perDay: daysLeft ? remaining / BigInt(daysLeft) : null,
    used,
    state: 'ok',
  }
}
