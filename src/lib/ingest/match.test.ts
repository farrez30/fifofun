import { describe, expect, it } from 'vitest'
import { accountForHint, accountForNote, pairUnique, twinOf, TWIN_WINDOW_MS } from './match'

const at = (minute: number) => new Date(Date.UTC(2026, 10, 27, 15, minute))
const row = (id: string, minute: number, rupiah = 10_000) => ({ id, occurredAt: at(minute), amount: BigInt(rupiah) * 100n })

describe('twinOf', () => {
  it('finds the one statement row with the same amount inside the window', () => {
    expect(twinOf(row('e', 0), [row('s', 3), row('x', 3, 20_000)])).toEqual({ kind: 'one', id: 's' })
  })

  it('still pairs the slowest drift measured on real data (55 minutes)', () => {
    expect(twinOf(row('e', 0), [row('s', 55)])).toEqual({ kind: 'one', id: 's' })
  })

  it('stops at the window edge, inclusive', () => {
    const edge = { id: 's', occurredAt: new Date(at(0).getTime() + TWIN_WINDOW_MS), amount: 1_000_000n }
    const past = { id: 'p', occurredAt: new Date(at(0).getTime() + TWIN_WINDOW_MS + 1), amount: 1_000_000n }
    expect(twinOf(row('e', 0), [edge])).toEqual({ kind: 'one', id: 's' })
    expect(twinOf(row('e', 0), [past])).toEqual({ kind: 'none' })
  })

  it('reports every candidate when there is more than one', () => {
    expect(twinOf(row('e', 30), [row('a', 0), row('b', 60)])).toEqual({ kind: 'many', ids: ['a', 'b'] })
  })
})

describe('pairUnique', () => {
  it('pairs one email with one statement row', () => {
    const { pairs, ambiguous } = pairUnique([row('e1', 0)], [row('s1', 2)])
    expect(pairs.map((p) => [p.left.id, p.right.id])).toEqual([['e1', 's1']])
    expect(ambiguous).toEqual([])
  })

  it('leaves two equal parking payments half an hour apart for a person', () => {
    const { pairs, ambiguous } = pairUnique([row('e1', 0), row('e2', 30)], [row('s1', 2), row('s2', 32)])
    expect(pairs).toEqual([])
    expect(ambiguous.map((r) => r.id)).toEqual(['e1', 'e2'])
  })

  it('refuses a pair when the statement row is claimed by a second email', () => {
    const { pairs } = pairUnique([row('e1', 0), row('e2', 200)], [row('s1', 100)])
    // e1 sees s1 (100 min away is outside 90), so nothing pairs here at all.
    expect(pairs).toEqual([])
    const crowded = pairUnique([row('e1', 0), row('e2', 10)], [row('s1', 5)])
    expect(crowded.pairs).toEqual([])
    expect(crowded.ambiguous.map((r) => r.id)).toEqual(['e1', 'e2'])
  })
})

describe('accountForHint', () => {
  const accounts = [
    { id: 'mandiri', key: 'mandiri', name: 'Bank Mandiri' },
    { id: 'gopay', key: 'gopay', name: 'GoPay' },
    { id: 'emoney', key: 'emoney', name: 'e-Money' },
    { id: 'jago', key: null, name: 'Bank Jago' },
    { id: 'blu', key: null, name: 'blu (BCA Digital)' },
    { id: 'shopeepay', key: 'shopeepay', name: 'ShopeePay' },
  ]

  it.each([
    ['GoPay', 'gopay'],
    ['GOPAY Customer', 'gopay'],
    ['Mandiri e-money', 'emoney'],
    ['Flazz BCA', 'emoney'],
    ['ShopeePay', 'shopeepay'],
    ['Bank Jago', 'jago'],
    ['blu', 'blu'],
  ])('resolves %s', (hint, id) => {
    expect(accountForHint(hint, accounts)).toBe(id)
  })

  it('never resolves to the account the money left', () => {
    expect(accountForHint('Bank Mandiri', accounts, 'mandiri')).toBeNull()
  })

  it('resolves nothing for an unknown or empty hint, or a wallet the household does not hold', () => {
    expect(accountForHint('Bank Antah Berantah', accounts)).toBeNull()
    expect(accountForHint('', accounts)).toBeNull()
    expect(accountForHint(undefined, accounts)).toBeNull()
    expect(accountForHint('DANA', accounts)).toBeNull()
  })
})

describe('accountForNote', () => {
  const accounts = [
    { id: 'mandiri', key: 'mandiri', name: 'Bank Mandiri' },
    { id: 'bca', key: 'bca', name: 'Tabungan Utama' },
    { id: 'blu', key: null, name: 'blu (BCA Digital)' },
  ]

  it.each(['trf ke bca', 'nabung ke bca', 'TF KE BCA', 'pindah ke rek BCA', 'ke rek. bca', 'ke rekening BCA buat sewa', 'ke bank bca'])(
    'reads BCA as the destination in "%s"',
    (note) => {
      expect(accountForNote(note, accounts, 'mandiri')).toBe('bca')
    },
  )

  it.each(['', 'nabung', 'dari bca', 'bayar kartu kredit bca', 'isi flazz bca', 'ke blu bca', 'ke bca digital', 'ke BCA Syariah', 'cicilan ke bca finance', 'ke bcaa', 'voucher ke bioskop'])(
    'resolves nothing for "%s"',
    (note) => {
      expect(accountForNote(note, accounts, 'mandiri')).toBeNull()
    },
  )

  it('never resolves to the account the money left, or when there is no BCA account', () => {
    expect(accountForNote('trf ke bca', accounts, 'bca')).toBeNull()
    expect(accountForNote('trf ke bca', accounts.filter((a) => a.key !== 'bca'), 'mandiri')).toBeNull()
  })
})
