import { type Cell, EMPTY_CELL, type Sheet } from '@/lib/xlsx'

/**
 * A Livin' e-Statement reproduced in shape: scattered columns from merged
 * cells, a "No" header that does not sit above its own data, two rows per
 * transaction, and newline-separated description lines. Real statements are
 * never committed, so the layout is rebuilt here, once, for the parser's tests
 * and for the golden test that holds the Rust port to it.
 */

/** One sheet row: column index to cell value. A number is stored as a number. */
export type RowSpec = Record<number, string | number>

export function sheetFrom(spec: RowSpec[]): Sheet {
  const width = Math.max(...spec.flatMap((row) => Object.keys(row).map((k) => Number(k) + 1)), 1)
  const rows: Cell[][] = spec.map((row) => {
    const cells: Cell[] = Array.from({ length: width }, () => EMPTY_CELL)
    for (const [key, value] of Object.entries(row)) {
      cells[Number(key)] =
        typeof value === 'number'
          ? { text: String(value), kind: 'number', number: value }
          : { text: value, kind: 'text' }
    }
    return cells
  })
  return { name: 'Sheet1', rows, merges: [] }
}

export interface HeaderOverrides {
  period?: string
  opening?: string
  totalIn?: string
  totalOut?: string
  closing?: string
}

/** Header block and table header, matching the column positions of a real file. */
export function headerRows(overrides: HeaderOverrides = {}): RowSpec[] {
  return [
    { 0: 'e-Statement' },
    {},
    { 0: 'Nama/Name', 5: ':', 6: 'BUDI SANTOSO ', 11: 'Periode/Period', 12: ':    ', 13: overrides.period ?? '01 Mar 2026 - 31 Mar 2026' },
    { 0: 'Cabang/Branch', 5: ':', 6: 'KCP Jakarta Contoh', 11: 'Dicetak pada/Issued on', 12: ':', 13: '19 Aug 2026' },
    { 0: 'Tabungan Payroll', 16: 'Saldo Awal/Initial Balance', 21: overrides.opening ?? '1.000.000,00' },
    { 16: 'Dana Masuk/Incoming Transactions', 21: overrides.totalIn ?? '200.000,00' },
    { 0: 'Nomor Rekening/Account Number', 8: ':', 9: '1230000000001', 16: 'Dana Keluar/Outgoing Transactions', 21: overrides.totalOut ?? '51.000,00' },
    { 0: 'Mata Uang/Currency', 8: ':', 9: 'IDR', 16: 'Saldo Akhir/Closing Balance', 21: overrides.closing ?? '1.149.000,00' },
    { 1: 'No', 4: 'Tanggal', 7: 'Keterangan', 15: 'Dana Masuk (IDR)', 18: 'Dana Keluar (IDR)', 21: 'Saldo (IDR)' },
    { 1: 'No', 4: 'Date', 7: 'Remarks', 15: 'Incoming Transactions (IDR)', 18: 'Outgoing Transactions (IDR)', 21: 'Balance (IDR)' },
  ]
}

export const FOOTER: RowSpec = {
  7: 'PT Bank Mandiri (Persero) Tbk. berizin dan diawasi oleh Otoritas Jasa Keuangan (OJK)',
  19: 'Mandiri Call 14000',
}

export function defaultBody(): RowSpec[] {
  return [
    { 0: 1, 4: '01 Mar 2026', 7: 'Pembayaran QR\nke KOPI KENANGAN CONTOH\n600000000001', 18: '50.000,00', 21: '950.000,00' },
    { 4: '16:59:49 WIB' },
    { 0: 2, 4: '02 Mar 2026', 7: 'Transfer dari BANK MANDIRI\nSITI RAHAYU 1230000000002\npatungan makan', 15: '200.000,00', 21: '1.150.000,00' },
    { 4: '18:50:42 WIB' },
    { 0: 3, 4: '31 Mar 2026', 7: 'Biaya administrasi rekening', 18: '1.000,00', 21: '1.149.000,00' },
    { 4: '23:59:00 WIB' },
    FOOTER,
  ]
}
