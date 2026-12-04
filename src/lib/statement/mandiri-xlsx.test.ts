import { describe, expect, it } from 'vitest'
import { parseIdAmount } from '@/lib/money'
import { StatementParseError, parseMandiriStatement } from './mandiri-xlsx'
import { defaultBody, headerRows, sheetFrom } from './fixtures/statement-sheet'

/**
 * The fixtures live in ./fixtures/statement-sheet.ts, shared with the golden
 * test for the Rust port. They mirror the real Livin' export in shape.
 */

function statement(body = defaultBody(), overrides = {}) {
  return parseMandiriStatement(sheetFrom([...headerRows(overrides), ...body]))
}

describe('parseMandiriStatement header', () => {
  it('reads the header block by label, not by cell position', () => {
    const { header } = statement()
    expect(header.accountHolder).toBe('BUDI SANTOSO')
    expect(header.branch).toBe('KCP Jakarta Contoh')
    expect(header.productName).toBe('Tabungan Payroll')
    expect(header.accountNumber).toBe('1230000000001')
    expect(header.currency).toBe('IDR')
    expect(header.periodStart).toEqual({ year: 2026, month: 3, day: 1 })
    expect(header.periodEnd).toEqual({ year: 2026, month: 3, day: 31 })
    expect(header.issuedOn).toEqual({ year: 2026, month: 8, day: 19 })
  })

  it('reads the money block as exact sen', () => {
    const { header } = statement()
    expect(header.openingBalance).toBe(parseIdAmount('1.000.000,00'))
    expect(header.totalIn).toBe(parseIdAmount('200.000,00'))
    expect(header.totalOut).toBe(parseIdAmount('51.000,00'))
    expect(header.closingBalance).toBe(parseIdAmount('1.149.000,00'))
  })

  it('fails loudly when the table header is absent', () => {
    expect(() => parseMandiriStatement(sheetFrom([{ 0: 'not a statement' }]))).toThrow(
      StatementParseError,
    )
  })
})

describe('parseMandiriStatement rows', () => {
  it('merges the time-only continuation row into its transaction', () => {
    const { rows } = statement()
    expect(rows).toHaveLength(3)
    expect(rows.every((row) => row.hasTime)).toBe(true)
    // 01 Mar 2026 16:59:49 WIB is 09:59:49 UTC.
    expect(rows[0].occurredAt.toISOString()).toBe('2026-03-01T09:59:49.000Z')
    expect(rows[2].occurredAt.toISOString()).toBe('2026-03-31T16:59:00.000Z')
  })

  it('keeps the description line breaks, which carry meaning', () => {
    const { rows } = statement()
    expect(rows[0].lines).toEqual([
      'Pembayaran QR',
      'ke KOPI KENANGAN CONTOH',
      '600000000001',
    ])
    expect(rows[2].lines).toEqual(['Biaya administrasi rekening'])
  })

  it('separates incoming from outgoing using the two amount columns', () => {
    const { rows } = statement()
    expect(rows[0].amountOut).toBe(parseIdAmount('50.000,00'))
    expect(rows[0].amountIn).toBe(0n)
    expect(rows[1].amountIn).toBe(parseIdAmount('200.000,00'))
    expect(rows[1].amountOut).toBe(0n)
  })

  it('reads the sequence number even though its header column is misaligned', () => {
    expect(statement().rows.map((row) => row.no)).toEqual([1, 2, 3])
  })

  it('stops at the footer instead of treating it as a transaction', () => {
    expect(statement().rows).toHaveLength(3)
  })

  it('still parses a transaction that has no continuation time row', () => {
    const body = defaultBody().filter((row) => row[4] !== '16:59:49 WIB')
    const { rows } = statement(body)
    expect(rows).toHaveLength(3)
    expect(rows[0].hasTime).toBe(false)
    // Falls back to Jakarta midnight, which is 17:00 UTC the day before.
    expect(rows[0].occurredAt.toISOString()).toBe('2026-02-28T17:00:00.000Z')
  })
})

describe('reconciliation', () => {
  it('passes when every layer agrees', () => {
    const { reconciliation } = statement()
    expect(reconciliation.ok).toBe(true)
    expect(reconciliation.issues).toEqual([])
    expect(reconciliation.sumIn).toBe(parseIdAmount('200.000,00'))
    expect(reconciliation.sumOut).toBe(parseIdAmount('51.000,00'))
  })

  it('points at the exact row when the running balance breaks', () => {
    const body = defaultBody()
    // Corrupt one balance cell, as a mis-parsed digit would.
    body[2] = { ...body[2], 21: '1.155.000,00' }
    const { reconciliation } = statement(body)

    const chain = reconciliation.issues.filter((issue) => issue.kind === 'balance-chain')
    // A single wrong balance is locally inconsistent both with the row before
    // it and with the row after it, so it surfaces as two adjacent breaks.
    expect(chain).toHaveLength(2)
    expect(chain[0].sheetRow).toBe(12)
    expect(chain[0].expected).toBe(parseIdAmount('1.155.000,00'))
    expect(chain[0].actual).toBe(parseIdAmount('1.150.000,00'))
    expect(chain[1].sheetRow).toBe(14)
  })

  it('does not cascade a dropped row into every row after it', () => {
    // Dropping a transaction is the failure mode that could cascade: every
    // later balance would disagree if the check were not row-local.
    const body = defaultBody().slice(2)
    const { reconciliation } = statement(body)

    const chain = reconciliation.issues.filter((issue) => issue.kind === 'balance-chain')
    expect(chain).toHaveLength(1)
    expect(chain[0].sheetRow).toBe(10)
  })

  it('catches a dropped row through the header totals', () => {
    const body = defaultBody().slice(2) // drop the first transaction and its time row
    const { reconciliation } = statement(body)

    const kinds = reconciliation.issues.map((issue) => issue.kind)
    expect(kinds).toContain('total-out')
    expect(reconciliation.ok).toBe(false)
  })

  it('catches a header whose own arithmetic is inconsistent', () => {
    const { reconciliation } = statement(defaultBody(), { closing: '1.148.000,00' })
    expect(reconciliation.issues.map((i) => i.kind)).toContain('closing-balance')
  })
})
