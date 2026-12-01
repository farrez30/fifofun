import { describe, expect, it } from 'vitest'
import { buildKokpit } from './kokpit'

// 15 Dec 2026, midday Jakarta: 17 days left counting today (15..31).
const MID_DEC = new Date('2026-12-15T05:00:00Z')

describe('buildKokpit', () => {
  it('divides what is left by the days left, today included', () => {
    const k = buildKokpit('2026-12', 6_800_000_00n, 2_550_000_00n, MID_DEC)
    expect(k.state).toBe('ok')
    expect(k.daysLeft).toBe(17)
    expect(k.remaining).toBe(4_250_000_00n)
    expect(k.perDay).toBe(4_250_000_00n / 17n)
    expect(k.used).toBe(37.5)
  })

  it('has no per-day figure for a month that is not the current one', () => {
    const k = buildKokpit('2026-07', 1_000_000_00n, 400_000_00n, MID_DEC)
    expect(k.daysLeft).toBeNull()
    expect(k.perDay).toBeNull()
    expect(k.remaining).toBe(600_000_00n)
    expect(k.state).toBe('ok')
  })

  it('counts the last day of the month as one day left', () => {
    const k = buildKokpit('2026-12', 310_000_00n, 0n, new Date('2026-12-31T05:00:00Z'))
    expect(k.daysLeft).toBe(1)
    expect(k.perDay).toBe(310_000_00n)
  })

  it('reads a Jakarta midnight crossing as the next day, not the UTC date', () => {
    // 16:30 UTC on the 14th is 23:30 on the 14th in Jakarta; 17:30 UTC is 00:30 on the 15th.
    expect(buildKokpit('2026-12', 1n, 0n, new Date('2026-12-14T16:30:00Z')).daysLeft).toBe(18)
    expect(buildKokpit('2026-12', 1n, 0n, new Date('2026-12-14T17:30:00Z')).daysLeft).toBe(17)
  })

  it('marks an overrun, keeps the ring full, and gives no spendable figure', () => {
    const k = buildKokpit('2026-12', 1_000_000_00n, 1_300_000_00n, MID_DEC)
    expect(k.state).toBe('over')
    expect(k.remaining).toBe(-300_000_00n)
    expect(k.perDay).toBeNull()
    expect(k.used).toBe(100)
  })

  it('says there is nothing to judge when no budget exists', () => {
    const k = buildKokpit('2026-12', 0n, 50_000_00n, MID_DEC)
    expect(k.state).toBe('none')
    expect(k.perDay).toBeNull()
    expect(k.used).toBe(0)
  })

  it('a budget used to the last rupiah leaves zero per day, not null', () => {
    const k = buildKokpit('2026-12', 500_000_00n, 500_000_00n, MID_DEC)
    expect(k.state).toBe('ok')
    expect(k.perDay).toBe(0n)
    expect(k.used).toBe(100)
  })
})
