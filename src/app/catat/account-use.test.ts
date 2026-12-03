import { describe, expect, it } from 'vitest'
import { rankByUse } from './account-use'

const accounts = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
const row = (from: string | null, to: string | null = null) => ({ fromAccountId: from, toAccountId: to })

describe('rankByUse', () => {
  it('puts the most used account first and counts both ends of a transfer', () => {
    const ranked = rankByUse(accounts, [row('c'), row('c', 'd'), row('d'), row('c')])
    expect(ranked.map((a) => a.id)).toEqual(['c', 'd', 'a', 'b'])
  })

  it('keeps the incoming order for accounts never used and for ties', () => {
    expect(rankByUse(accounts, []).map((a) => a.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(rankByUse(accounts, [row('d'), row('b')]).map((a) => a.id)).toEqual(['b', 'd', 'a', 'c'])
  })

  it('ignores accounts that no longer exist and rows without one', () => {
    const ranked = rankByUse(accounts, [row('gone'), row(null), row('b')])
    expect(ranked.map((a) => a.id)).toEqual(['b', 'a', 'c', 'd'])
  })
})
