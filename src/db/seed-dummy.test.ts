import { describe, expect, it } from 'vitest'
import { buildRows, dedupeKeys } from './seed-dummy'

const TODAY = '2026-12-02'
const rows = buildRows(TODAY)

describe('buildRows (data dummy)', () => {
  it('gives the same ledger on every run for the same day', () => {
    expect(buildRows(TODAY)).toEqual(rows)
  })

  it('covers about three months and ends today', () => {
    const days = rows.map((r) => r.day).sort()
    expect(days[0] >= '2026-08-31' && days[0] <= '2026-09-03').toBe(true)
    expect(days.at(-1)).toBe(TODAY)
    expect(new Set(days.map((d) => d.slice(0, 7))).size).toBe(4)
  })

  it('puts account sides where the database expects them', () => {
    for (const r of rows) {
      if (r.cashflow === 'transfer') expect(r.from && r.to).toBeTruthy()
      else if (r.cashflow === 'income' || r.cashflow === 'receivable_settled' || r.cashflow === 'from_asset') {
        expect(r.to).toBeTruthy()
        expect(r.from).toBeUndefined()
      } else {
        expect(r.from).toBeTruthy()
        expect(r.to).toBeUndefined()
      }
      expect(r.rupiah).toBeGreaterThan(0)
    }
  })

  it('includes every scenario worth looking at by eye', () => {
    expect(rows.filter((r) => r.review)).toHaveLength(3)
    expect(rows.some((r) => r.passThrough)).toBe(true)
    expect(rows.some((r) => r.deleted)).toBe(true)
    expect(rows.some((r) => r.cashflow === 'receivable_new')).toBe(true)
    expect(rows.some((r) => r.cashflow === 'receivable_settled')).toBe(true)
    expect(rows.some((r) => r.rupiah % 1 !== 0)).toBe(true)
    expect(rows.some((r) => r.description.length > 140 && r.description.includes('<b>'))).toBe(true)
    expect(rows.some((r) => r.from === 'shopeepay')).toBe(true)
  })

  it('fills every kind of pot, and takes some money back out of one', () => {
    for (const cashflow of ['invest_savings', 'sinking_fund', 'financial_goal', 'from_asset'] as const) {
      expect(rows.some((r) => r.cashflow === cashflow)).toBe(true)
    }
    // Dana Rumah is a pot with a target and nothing in it, on purpose.
    expect(rows.some((r) => r.category === 'Dana Rumah')).toBe(false)
  })

  it('pays salary on the 25th and rent on the 1st, once each month', () => {
    const salary = rows.filter((r) => r.category === 'Gaji')
    expect(salary.every((r) => r.day.endsWith('-25'))).toBe(true)
    expect(salary).toHaveLength(3)
    const rent = rows.filter((r) => r.category === 'Kos & Sewa')
    expect(rent.every((r) => r.day.endsWith('-01'))).toBe(true)
  })

  it('keys every row once, and the same row keeps its key when the window slides a day', () => {
    const keys = dedupeKeys(rows)
    expect(new Set(keys).size).toBe(rows.length)

    // The next day's window starts and ends a day later. Every ordinary row
    // (everything but the handful placed relative to today) must come out
    // with the same key, or a second run would insert the ledger again.
    const nextKeys = new Set(dedupeKeys(buildRows('2026-12-03')))
    const kept = keys.filter((k) => nextKeys.has(k)).length
    const specialRows = 19
    expect(kept).toBeGreaterThanOrEqual(keys.length - specialRows - 8)
  })
})
