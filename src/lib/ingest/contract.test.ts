import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dedupeKeyFor, ingestItem, isMoney, parseItems, type MoneyItem } from './contract'

/**
 * The agreement with Agent OS. `ingest-contract.json` is the shared fixture:
 * the same file sits in ayam-pod and its sender test produces exactly these
 * items from real-shaped emails, so a change on either side breaks a test on
 * that side before it breaks the other.
 */

const fixture = JSON.parse(readFileSync(join(__dirname, 'ingest-contract.json'), 'utf8')) as {
  valid: unknown[]
  invalid: { why: string; item: unknown }[]
}

const TS = Date.UTC(2026, 10, 27, 15, 13)

describe('ingest contract', () => {
  it('accepts every valid fixture item', () => {
    for (const item of fixture.valid) {
      const parsed = ingestItem.safeParse(item)
      expect(parsed.success, JSON.stringify(item)).toBe(true)
    }
  })

  it('rejects every invalid fixture item', () => {
    for (const { why, item } of fixture.invalid) {
      expect(ingestItem.safeParse(item).success, why).toBe(false)
    }
  })

  it('keeps the valid items of a mixed batch and reports the rest by index', () => {
    const { items, rejected } = parseItems([
      { source: 'mandiri', ref: 'MDR-1234', ts: TS, kind: 'expense', amount: 1000 },
      { source: 'mandiri', ref: 'MDR-1235', ts: TS, kind: 'detail', amount: 1000 },
      { source: 'pln', ref: 'PLN-1', ts: TS, kind: 'expense', amount: 1000 },
      { source: 'pln', ref: 'PLN-0001', ts: TS, kind: 'detail', amount: 20000 },
    ])
    expect(items.map((i) => i.index)).toEqual([0, 3])
    expect(rejected.map((r) => r.index)).toEqual([1, 2])
  })

  it('refuses half rupiah, zero and negative amounts', () => {
    for (const amount of [0, -5, 10.5]) {
      expect(ingestItem.safeParse({ source: 'bca', ref: 'BCA-0001', ts: TS, kind: 'expense', amount }).success).toBe(false)
    }
  })

  it('refuses a merchant long enough to be a pasted email body', () => {
    const merchant = 'x'.repeat(121)
    expect(ingestItem.safeParse({ source: 'bca', ref: 'BCA-0001', ts: TS, kind: 'expense', amount: 1, merchant }).success).toBe(false)
  })

  it('defaults status to ok and text to empty', () => {
    const item = ingestItem.parse({ source: 'bca', ref: 'BCA-0001', ts: TS, kind: 'expense', amount: 1 })
    expect(item).toMatchObject({ status: 'ok', merchant: '', note: '' })
  })

  it('stores a money item under a key that names its source and reference', () => {
    const item = ingestItem.parse({ source: 'mandiri', ref: 'MDR-9', ts: TS, kind: 'expense', amount: 1 })
    expect(isMoney(item)).toBe(true)
    expect(dedupeKeyFor(item as MoneyItem)).toBe('agentos:mandiri:MDR-9')
  })
})
