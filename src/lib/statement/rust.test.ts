import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { ENCRYPTED_WORKBOOK, ENCRYPTED_WORKBOOK_PASSWORD } from '@/lib/xlsx/fixtures/encrypted-workbook'
import { bothPipelines, firstDifference, type Failure, type Outcome, viaRust, viaTypeScript } from './fixtures/compare'
import { defaultBody, headerRows, type RowSpec } from './fixtures/statement-sheet'
import {
  encryptWorkbook,
  type EncryptOptions,
  type Movement,
  sheetParts,
  statementRows,
  workbookFromRows,
  zipParts,
} from './fixtures/workbook'
import { WALLET_ACCOUNT_KEYS, type ConversionOptions } from './to-ledger'

/**
 * The golden test for the Rust port (ADR 0011).
 *
 * Every workbook below goes through both pipelines, bytes in, and the whole
 * result has to come out identical: header, every row, the reconciliation,
 * every ledger entry, review item and classification. Where both refuse a
 * file, the error has to be the same class with the same message, except for
 * TypeError and RangeError, whose wording belongs to V8 rather than to this
 * code; there the class of failure and the stage are compared.
 *
 * `scripts/emas-statement.ts` runs the same comparison over real statements,
 * which are never committed.
 */

/** Runs both and insists they agree. Returns the TypeScript outcome. */
function same(bytes: Uint8Array, options: ConversionOptions | null = null, password: string | null = null): Outcome {
  const { expected, actual } = bothPipelines(bytes, password, options)
  expect(actual).toStrictEqual(expected)
  // The CLI's own comparison has to agree, or it would call real files equal
  // that this test would not.
  expect(firstDifference(expected, actual)).toBeNull()
  return expected
}

function ok(outcome: Outcome) {
  if ('error' in outcome) throw new Error(`Expected a statement, got ${JSON.stringify(outcome.error)}`)
  return outcome
}

function err(outcome: Outcome): Failure {
  if (!('error' in outcome)) throw new Error('Expected a failure, got a statement')
  return outcome.error
}

// --- Options, as the tests of to-ledger and import-statement build them -------

const OPTIONS: ConversionOptions = {
  ownIdentifiers: ['081200000001'],
  accounts: {
    bankAccountId: 'mandiri',
    cashAccountId: 'cash',
    wallets: { GoPay: 'gopay', DANA: 'dana', ShopeePay: 'shopeepay' },
  },
}

const IMPORT_OPTIONS: ConversionOptions = {
  ownIdentifiers: ['081200000001', '+62 858-0000-0001'],
  ownAccounts: ['103000000001', '1170000000009'],
  employerNames: ['PT SUMBER MAKMUR'],
  accounts: {
    bankAccountId: 'mandiri',
    cashAccountId: 'cash',
    wallets: WALLET_ACCOUNT_KEYS,
    // 1170000000009 is the household's but has no account here, which is the
    // half-recorded transfer the review queue exists for.
    byNumber: { '103000000001': 'jago' },
  },
}

const BARE_OPTIONS: ConversionOptions = { accounts: { bankAccountId: 'mandiri' } }

const NARROW_WINDOW: ConversionOptions = { ...OPTIONS, passThroughWindowHours: 0.01 }

// --- Movements covering every rule the classifier has ---------------------

let clock = Date.parse('2026-03-01T01:00:00.000Z')
function at(minutes = 61): string {
  clock += minutes * 60_000
  return new Date(clock).toISOString()
}

function movement(lines: string[], amount: string, direction: 'in' | 'out' = 'out', when = at()): Movement {
  return direction === 'in' ? { at: when, lines, in: amount } : { at: when, lines, out: amount }
}

const FEE_TIME = at()
const PASS_TIME = Date.parse(at())

const EVERY_RULE: Movement[] = [
  movement(['Pembayaran QR', 'ke KOPI KENANGAN CONTOH', '600000000001'], '49.000,00'),
  movement(['Pembayaran QR', 'ke ABCDEFGHIJKLMNOPQRSTUVWXY', '1'], '10.000,00'),
  // One short of the QRIS limit: the case a limit that drifts by one breaks.
  movement(['Pembayaran QR', 'ke ABCDEFGHIJKLMNOPQRSTUVWX', 'A1'], '10.000,00'),
  movement(['Pembayaran QR', 'ke SPBU CONTOH RAYA SATU1...', '1'], '10.000,00'),
  movement(['Transfer QR ke WARUNG CONTOH SEJAHTERA ABADI', 'x', '700000000002'], '24.000,00'),
  movement(['Pembayaran Danatopup', '89508081200000001'], '100.000,00', 'out', FEE_TIME),
  movement(['Biaya transaksi bank', 'Pembayaran Danatopup', '89508081200000001'], '1.000,00', 'out', FEE_TIME),
  movement(['Biaya transfer BI Fast', 'Transfer BI Fast'], '2.500,00'),
  movement(['Biaya administrasi rekening'], '12.500,00'),
  movement(['Biaya administrasi kartu debit'], '3.000,00'),
  movement(['Biaya gagal transaksi'], '1.000,00'),
  movement(['Transfer ke BANK MANDIRI', 'SITI RAHAYU 1230000000002', 'laundry'], '90.332,00'),
  movement(['Transfer ke BANK MANDIRI', 'LAUNDRY SEJAHTERA IN 1230000000004'], '50.000,00'),
  movement(['Transfer dari BANK MANDIRI', 'DEWI LESTARI 1230000000003', 'titipan'], '1.950.000,00', 'in'),
  movement(['Transfer dari BANK MANDIRI', 'BUDI SANTOSO 1170000000009', 'pindah saldo'], '231.941,00', 'in'),
  movement(['Transfer ke BANK MANDIRI', 'NAMA TANPA NOMOR'], '5.000,00'),
  movement(['Transfer antar Mandiri', 'DARI PT SUMBER MAKMUR SEJAHTERA', 'Sal TUKK Bln Mar 202 202600000000000001'], '6.060.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI PT SUMBER MAKMUR SEJAHTERA', 'Rapel Sal TUKK Bln J 202500000000000003'], '1.000.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI PT SUMBER MAKMUR SEJAHTERA', 'THR thn 2026 SumberM 202600000000000004'], '6.000.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI PT SUMBER MAKMUR SEJAHTERA', 'Saltwater'], '100,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI DOMPET ANAK BANGSA', 'ref', '9000001'], '86.900,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI AIRPAY INTERNATIONAL', 'ref'], '12.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI VISIONET INTERNASIONAL'], '7.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI ESPAY DEBIT INDONESIA', 'x'], '8.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI FLIPTECH LENTERA INS', '700000000-123000000 pesanan makanan', 'R1'], '260.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI FLIPTECH LENTERA INS', 'refund'], '20.000,00'),
  movement(['Transfer antar Mandiri', 'DARI SOMEONE ELSE', 'x'], '10.000,00', 'in'),
  movement(['Transfer antar Mandiri', 'DARI'], '10.000,00'),
  movement(['Transfer BI Fast', 'Dari BCA', 'AGUS PRASETYO WIBOWO 0180000001', 'langganan bulanan'], '177.000,00', 'in'),
  movement(['Transfer BI Fast', 'Ke BANK CONTOH', 'NAMA 123456'], '141.000,00'),
  movement(['Transfer BI Fast', 'Dari', 'NAMA 123456'], '800.000,00', 'in'),
  movement(['Transfer BI Fast', 'Kenanga', 'NAMA 1234567'], '1.000,00'),
  movement(['Transfer BI Fast', 'Dari BANK JAGO', 'BUDI SANTOSO 103000000001', 'transfer back'], '60.100,00', 'in'),
  movement(['Transfer BI Fast', 'Ke BANK JAGO', 'BUDI SANTOSO 103000000001'], '45.000,00'),
  movement(['Transfer dari Bank lain', 'Dari BANK LAIN', 'PENGIRIM 99999999'], '15.000,00', 'in'),
  movement(['Transfer ke Bank lain', 'Ke BANK LAIN', 'PENERIMA 88888888'], '16.000,00'),
  movement(['Pembayaran GoPay Customer', '081200000001'], '80.500,00'),
  movement(['Pembayaran GoPay Customer', '081200000009'], '44.500,00'),
  movement(['Pembayaran ShopeePay', '893081200000001'], '109.000,00'),
  movement(['Pembayaran OVO', '085800000001'], '50.000,00'),
  movement(['Pembayaran LinkAja', '6285800000001'], '25.000,00'),
  movement(['Top-up e-money', '6032000000000001'], '30.000,00'),
  movement(['Penarikan tunai di ATM', 'BANK MANDIRI T0800143'], '100.000,00'),
  movement(['Biaya penarikan tunai', 'Penarikan tunai di ATM'], '7.500,00'),
  movement(['Transaksi e-Commerce', 'VAP-CURSOR, AI'], '352.701,34'),
  movement(['Koreksi transaksi e-Commerce', 'VAP-GOOGLE *SER'], '16.132,00', 'in'),
  movement(['Sesuatu Yang Baru', 'detail'], '1.000,00'),
  movement(['Uang Masuk Misterius'], '2.000,00', 'in'),
  movement(['Pembayaran Sesuatu Baru', '123456'], '50.000,00'),
  movement(['Pembayaran PLN Prabayar', '12345678901'], '200.000,00'),
  // Pass-through: one arrival settled by the nearest departure, a second
  // arrival of the same amount left as income.
  { at: new Date(PASS_TIME).toISOString(), lines: ['Transfer dari BANK MANDIRI', 'IBU CONTOH 1230000000009', 'passpor'], in: '1.950.000,00' },
  { at: new Date(PASS_TIME + 30_000).toISOString(), lines: ['Transfer dari BANK MANDIRI', 'IBU CONTOH 1230000000009', 'passpor'], in: '1.950.000,00' },
  { at: new Date(PASS_TIME + 60_000).toISOString(), lines: ['Pembayaran Danatopup', '89508081200000001'], out: '1.950.000,00' },
  { at: new Date(PASS_TIME + 3_600_000 * 20).toISOString(), lines: ['Pembayaran Danatopup', '89508089999999999'], out: '1.950.000,00' },
]

const UNICODE: Movement[] = [
  movement(['Transfer ke BANK MANDIRI', `${'\u{1F600}'.repeat(10)} 1230000000002`, 'emoji'], '1.000,00'),
  movement(['Transfer ke BANK MANDIRI', `${'\u{1F600}'.repeat(9)}a 1230000000002`], '1.000,00'),
  movement(['Pembayaran QR', 'ke  KÖFFIE HUIS　JAKARTA ', '600000000003'], '1.000,00'),
  movement(['  Transfer ke   BANK MANDIRI ', 'X Y 1230000000005'], '1.000,00'),
  movement(['Pembayaran QR', 'ke CAFÉ ÉTOILE ÄÖÜ ß', '1'], '1.000,00'),
  movement(['Transfer Ke BANK MANDIRI', 'KELVIN 1234567'], '1.000,00'),
  movement(['Transfer antar Mandiri', 'DARI pt sumber makmur straße', 'gaji maret'], '1.000,00', 'in'),
]

const EVERY_RULE_WORKBOOK = workbookFromRows(statementRows(EVERY_RULE, 100_000_000_00n))

// --- Plain workbooks ---------------------------------------------------------

describe('the Rust pipeline matches the TypeScript one', () => {
  describe('statements that reconcile', () => {
    it('reads the statement the parser tests use, as inline strings and as shared strings', () => {
      for (const shared of [false, true]) {
        const outcome = ok(same(workbookFromRows([...headerRows(), ...defaultBody()], { shared }), OPTIONS))
        expect(outcome.statement.reconciliation.ok).toBe(true)
        expect(outcome.statement.rows).toHaveLength(3)
      }
    })

    it('classifies every rule identically under every set of options', () => {
      const seen = new Set<string>()
      for (const options of [OPTIONS, IMPORT_OPTIONS, BARE_OPTIONS, NARROW_WINDOW]) {
        const { statement, conversion } = ok(same(EVERY_RULE_WORKBOOK, options))
        expect(statement.reconciliation.ok).toBe(true)
        for (const c of conversion!.classifications) seen.add(`${c.ruleId}:${c.kind}`)
      }
      // Each TransactionKind, through each rule that produces it.
      const kinds = new Set([...seen].map((rule) => rule.split(':')[1]))
      expect([...kinds].sort()).toEqual(
        [
          'bank-fee', 'biller-payment', 'bonus', 'cash-withdrawal', 'ecommerce-card', 'own-transfer',
          'qris-payment', 'refund', 'salary', 'transfer-in', 'transfer-out', 'unknown', 'wallet-topup',
          'wallet-withdrawal',
        ].sort(),
      )
      expect(seen.size).toBeGreaterThanOrEqual(30)
    })

    it('links fees and settles pass-through money the same way', () => {
      const { conversion } = ok(same(EVERY_RULE_WORKBOOK, OPTIONS))
      expect(conversion!.entries.some((entry) => entry.feeParentId)).toBe(true)
      expect(conversion!.passThroughIds.length).toBeGreaterThan(0)
    })

    it('reads Unicode descriptions, name limits in UTF-16 units and ASCII-only case folding the same way', () => {
      ok(same(workbookFromRows(statementRows(UNICODE)), IMPORT_OPTIONS))
    })

    it('parses without options and leaves conversion out', () => {
      expect(ok(same(EVERY_RULE_WORKBOOK)).conversion).toBeNull()
    })

    it('falls back to Jakarta midnight for a row with no time', () => {
      const body = defaultBody().filter((row) => row[4] !== '16:59:49 WIB')
      ok(same(workbookFromRows([...headerRows(), ...body]), OPTIONS))
    })
  })

  describe('statements that do not reconcile', () => {
    it('reports the same breaks for a corrupted balance, a dropped row and a bad header', () => {
      const corrupted = defaultBody()
      corrupted[2] = { ...corrupted[2], 21: '1.155.000,00' }
      for (const spec of [
        [...headerRows(), ...corrupted],
        [...headerRows(), ...defaultBody().slice(2)],
        [...headerRows({ closing: '1.148.000,00' }), ...defaultBody()],
        [...headerRows({ totalIn: '1,00' }), ...defaultBody()],
      ]) {
        const { statement } = ok(same(workbookFromRows(spec), OPTIONS))
        expect(statement.reconciliation.ok).toBe(false)
      }
    })

    it('names the row by its printed number, including the odd ones a stored number allows', () => {
      // Math.round of -0.4 is -0, and "Infinity" is a number to Number().
      for (const no of [-0.4, 2.5, 1e21, 'Infinity', '0x1F', ' 7 ']) {
        const body = defaultBody()
        body[0] = { ...body[0], 0: no, 21: '1,00' }
        ok(same(workbookFromRows([...headerRows(), ...body])))
      }
    })
  })

  describe('statements the parser refuses', () => {
    const refuse = (spec: RowSpec[]) => err(same(workbookFromRows(spec)))

    it('a sheet that is not a Mandiri statement', () => {
      const xml = `<worksheet><sheetData>
  <row r="1"><c r="A1" t="inlineStr"><is><t>Tanggal</t></is></c><c r="C1" t="inlineStr"><is><t>Saldo</t></is></c></row>
  <row r="2"><c r="A2" t="inlineStr"><is><t>01 Mar 2026</t></is></c><c r="C2"><v>1552574.5</v></c></row>
</sheetData></worksheet>`
      expect(err(same(zipParts({ 'xl/worksheets/sheet1.xml': xml })))).toMatchObject({ kind: 'parse' })
    })

    it('each missing header label, by its own sentence', () => {
      const labels = ['Nama/Name', 'Periode/Period', 'Nomor Rekening/Account Number', 'Saldo Awal/Initial Balance',
        'Dana Masuk/Incoming Transactions', 'Dana Keluar/Outgoing Transactions', 'Saldo Akhir/Closing Balance']
      for (const label of labels) {
        const spec = [...headerRows(), ...defaultBody()].map((row) =>
          Object.fromEntries(Object.entries(row).filter(([, value]) => value !== label)),
        )
        expect(refuse(spec).kind).toBe('parse')
      }
    })

    it('a period it cannot read, and one whose shape is right and month is not', () => {
      expect(refuse([...headerRows({ period: 'Maret 2026' }), ...defaultBody()]).kind).toBe('parse')
      expect(refuse([...headerRows({ period: '01 Xyz 2026 - 31 Mar 2026' }), ...defaultBody()])).toMatchObject({
        kind: 'error',
        message: 'Unknown month abbreviation: "Xyz"',
      })
      expect(refuse([...headerRows({ period: '31 Feb 2026 - 31 Mar 2026' }), ...defaultBody()]).kind).toBe('error')
    })

    it('an amount that is not an amount', () => {
      const body = defaultBody()
      body[0] = { ...body[0], 18: '50.000.0' }
      expect(refuse([...headerRows(), ...body]).kind).toBe('error')
      const blank = defaultBody()
      blank[0] = { ...blank[0], 21: '' }
      refuse([...headerRows(), ...blank])
    })
  })

  describe('dates, times and amounts at their edges', () => {
    it('reads them the same way', () => {
      const body: RowSpec[] = [
        { 0: 1, 4: '29 Feb 2024', 7: 'Biaya administrasi rekening', 18: 'Rp 1.000', 21: 'Rp -1.000' },
        { 4: '00:00:01 wib' },
        { 0: 2, 4: '01  Jan  0024', 7: 'Pembayaran QR\r\nke A\r\n\r\n1', 15: 'IDR. 1.000,5', 21: '-Rp0,50' },
        { 4: '23:59:59' },
        { 0: 3, 4: '31 Apr 2026', 7: 'not a real day, so not a row' },
        { 0: 4, 4: '24:00:00 WIB', 7: 'not a time either' },
        { 0: 5, 4: '01 Agu 2026', 7: 'Biaya administrasi', 18: '0,05', 21: '-0,55' },
        { 4: '12:00:00' },
        { 4: '13:00:00 WIB' },
      ]
      ok(same(workbookFromRows([...headerRows({ period: '01 Mei 2026 -31 Des 2026' }), ...body]), BARE_OPTIONS))
    })
  })

  describe('the .xlsx container', () => {
    it('refuses what is not a ZIP, a truncated ZIP and a ZIP with no worksheet', () => {
      expect(err(same(strToU8('this is a text file, not a workbook')))).toMatchObject({ message: 'invalid zip data' })
      const whole = EVERY_RULE_WORKBOOK
      for (const cut of [0.5, 0.9, 0.99]) err(same(whole.slice(0, Math.floor(whole.length * cut))))
      expect(err(same(zipSync({ 'xl/sharedStrings.xml': strToU8('<sst/>') })))).toMatchObject({
        message: 'Workbook contains no worksheet',
      })
      err(same(new Uint8Array(0)))
    })

    it('flips a byte at a time through a real workbook and agrees on every result', () => {
      const base = workbookFromRows([...headerRows(), ...defaultBody()])
      for (let at = 0; at < base.length; at += 7) {
        const damaged = base.slice()
        damaged[at] ^= 0x5a
        same(damaged, OPTIONS)
      }
    })

    it('reads the first sheet by name order, and ignores parts it does not want', () => {
      const parts = sheetParts([...headerRows(), ...defaultBody()])
      const workbook = zipParts({
        'xl/worksheets/sheet2.xml': '<worksheet/>',
        'xl/worksheets/sheet10.xml': parts['xl/worksheets/sheet1.xml'],
        'xl/workbook.xml': '<workbook/>',
        'xl/media/gambar-é.png': new Uint8Array([1, 2, 3]),
      })
      ok(same(workbook, OPTIONS))
    })

    it('refuses a part past the size ceiling with the same sentence', () => {
      const bomb = zipSync({ 'xl/worksheets/sheet1.xml': strToU8('a'.repeat(32 * 1024 * 1024 + 1)) })
      expect(err(same(bomb)).message).toMatch(/over the 33554432 byte limit/)
      // Small enough to read, so it reaches the parser and is refused there.
      expect(err(same(zipSync({ 'xl/worksheets/sheet1.xml': strToU8('<x/>'.repeat(600_000)) }))).kind).toBe('parse')
    })

    it('refuses a grid too large to allocate with the same sentence', () => {
      const far = (ref: string, row: string) =>
        `<worksheet><sheetData><row r="${row}"><c r="${ref}" t="str"><v>x</v></c></row></sheetData></worksheet>`
      for (const [ref, row] of [['XFD1048576', '1048576'], ['A99999999999999999999', '1'], ['AAAAAAAAAA1', '1']]) {
        expect(err(same(zipParts({ 'xl/worksheets/sheet1.xml': far(ref, row) }))).message).toMatch(/cell limit/)
      }
    })
  })

  describe('sheet XML the way fast-xml-parser reads it', () => {
    const base = sheetParts([...headerRows(), ...defaultBody()])['xl/worksheets/sheet1.xml']
    const variant = (edit: (xml: string) => string, extra: Record<string, string> = {}) =>
      same(zipParts({ 'xl/worksheets/sheet1.xml': edit(base), ...extra }), OPTIONS)

    it('agrees on markup a strict parser would refuse or read differently', () => {
      const edits: Array<(xml: string) => string> = [
        (x) => `﻿${x.replaceAll('><', '>\r\n<')}`,
        (x) => x.replace('<sheetData>', '<sheetData><!-- a comment --><?pi data?>'),
        (x) => x.replace('Pembayaran QR\nke KOPI', '<![CDATA[Pembayaran QR]]>\nke KOPI &amp; TEH &#10;&#0;&#x1;&foo;&'),
        (x) => x.replace('Biaya administrasi rekening</t>', 'Biaya administrasi rekening</t><r><t>ignored</t></r>'),
        (x) => x.replace('<t xml:space="preserve">Biaya administrasi rekening</t>', '<r><t>Biaya </t></r><r><rPr/><t>administrasi</t></r><rPh><t>x</t></rPh><r><t> rekening</t></r>'),
        (x) => x.replace('</sheetData>', '</sheetDatum>'),
        (x) => x.replace('<?xml version="1.0"', '<?xml version="1.1"').replace('KOPI', 'KO&#x1;PI'),
        (x) => x.replaceAll(/ r="[A-Z]+\d+"/g, ''),
        (x) => x.replace('<row r="11">', '<row r="abc">'),
        (x) => x.replace('<row r="11">', '<row>'),
        (x) => x.replace('<mergeCell ref="A1:C1"/>', '<mergeCell ref="A1"/><mergeCell ref="A1:B2:C3"/>'),
        (x) => x.replace('<mergeCell ref="A1:C1"/>', '<mergeCell ref="X:Y"/>'),
        (x) => x.replace(/<c r="A11"><v>1<\/v><\/c>/, '<c r="A11" t="n"><v>1e0</v></c>'),
        (x) => x.replace(/<c r="A11"><v>1<\/v><\/c>/, '<c r="A11" t="b"><v>1</v></c><c r="B11" t="e"><v>#N/A</v></c>'),
        (x) => x.replace(/<c r="A11"><v>1<\/v><\/c>/, '<c r="A11" t="s"><v>-0</v></c>'),
        (x) => x.replace(/<c r="A11"><v>1<\/v><\/c>/, '<c r="A11" t="inlineStr"><is/></c>'),
        (x) => x.replace(/<c r="A11"><v>1<\/v><\/c>/, '<c r="A11"><v>1</v><v>2</v></c>'),
        (x) => x.replace('<worksheet', '<x:worksheet').replace('</worksheet>', '</x:worksheet>'),
        (x) => x.replace('<sheetData>', '<sheetData>\t<toString/><#text/>'),
        (x) => x.replace('<sheetData>', '<constructor/><sheetData>'),
        (x) => x.replace('</worksheet>', ''),
        (x) => x.replace('<sheetData>', '<sheetData><row r="1"><c r="A1" t="str"><v>unterminated'),
        (x) => x.replace('<c r="H11"', '<c r = "H11" t=\'inlineStr\''),
        (x) => `${'<a>'.repeat(101)}${x}`,
      ]
      for (const edit of edits) variant(edit)
    })

    it('reads shared strings with runs, phonetic text, a BOM and an index it does not have', () => {
      const parts = sheetParts([...headerRows(), ...defaultBody()], { shared: true })
      const sst = parts['xl/sharedStrings.xml']
      for (const shared of [
        `﻿${sst}`,
        sst.replace('<si><t xml:space="preserve">Tanggal</t></si>', '<si><r><t>Tang</t></r><r><t>gal</t></r><rPh><t>x</t></rPh></si>'),
        sst.replace('<si><t xml:space="preserve">Tanggal</t></si>', '<si/>'),
        '',
      ]) {
        same(zipParts({ ...parts, 'xl/sharedStrings.xml': shared }), OPTIONS)
      }
      same(zipParts({ ...parts, 'xl/worksheets/sheet1.xml': parts['xl/worksheets/sheet1.xml'].replace('<v>0</v>', '<v>999</v>') }))
    })
  })

  // --- Encrypted workbooks -----------------------------------------------------

  describe('password-protected workbooks', () => {
    const FIXTURE = new Uint8Array(ENCRYPTED_WORKBOOK)
    const PASSWORD = 'rahasia-uji'
    const statement = workbookFromRows(statementRows(EVERY_RULE.slice(0, 12), 100_000_000_00n))
    const locked = (options: EncryptOptions = {}) => encryptWorkbook(statement, PASSWORD, options)

    it('opens the msoffcrypto fixture, and refuses a wrong, empty or truncated attempt the same way', () => {
      expect(err(same(FIXTURE, OPTIONS, ENCRYPTED_WORKBOOK_PASSWORD)).kind).toBe('parse')
      expect(err(same(FIXTURE, OPTIONS, 'salah')).kind).toBe('wrong-password')
      expect(err(same(FIXTURE, OPTIONS, '')).kind).toBe('wrong-password')
      for (const length of [1536, 600, 4096]) err(same(FIXTURE.subarray(0, length), OPTIONS, PASSWORD))
    })

    it('decrypts and converts a whole statement under each cipher and hash Excel can write', () => {
      for (const options of [
        {},
        { exactSize: true },
        { keyBits: 128, hash: 'SHA256' },
        { keyBits: 192, hash: 'SHA1' },
        { hash: 'SHA384' },
        { spinCount: 0 },
      ] satisfies EncryptOptions[]) {
        const { conversion } = ok(same(locked(options), IMPORT_OPTIONS, PASSWORD))
        expect(conversion!.entries).toHaveLength(12)
      }
      expect(err(same(locked(), IMPORT_OPTIONS, 'Rahasia-uji')).kind).toBe('wrong-password')
      expect(err(same(locked(), IMPORT_OPTIONS, 'kata sandi 🔒 ünïcode')).kind).toBe('wrong-password')
    })

    it('refuses what it will not open with the same sentence', () => {
      const cases: EncryptOptions[] = [
        { editXml: (x) => x.replace('spinCount="1000"', 'spinCount="10000000"') },
        { editXml: (x) => x.replace('spinCount="1000"', 'spinCount="1.5"') },
        { editXml: (x) => x.replace('spinCount="1000"', '') },
        { editXml: (x) => x.replaceAll('cipherAlgorithm="AES"', 'cipherAlgorithm="DES"') },
        { editXml: (x) => x.replace('cipherChaining="ChainingModeCBC"', 'cipherChaining="ChainingModeCFB"') },
        { editXml: (x) => x.replaceAll('keyBits="256"', 'keyBits="512"') },
        { editXml: (x) => x.replaceAll('blockSize="16"', 'blockSize="8"') },
        { editXml: (x) => x.replaceAll('hashAlgorithm="SHA512"', 'hashAlgorithm="MD5"') },
        { editXml: (x) => x.replace('keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"', 'keyEncryptor uri="urn:certificate"') },
        { editXml: (x) => x.replace(/<keyData [^>]*\/>/, '') },
        { editXml: (x) => x.replace(/<keyData [^>]*\/>/, '<keyData>0</keyData>') },
        { editXml: (x) => x.replace(/<keyData [^>]*\/>/, '<keyData>tidak</keyData>') },
        { editXml: () => 'not xml at all' },
        { editXml: () => '' },
        { version: [3, 2] },
        { version: [4, 2] },
        { declaredSize: 40n * 1024n * 1024n },
        { declaredSize: 1_000_000n },
      ]
      for (const options of cases) {
        expect(err(same(locked(options), OPTIONS, PASSWORD)).kind).toBe('unsupported-workbook')
      }
    })

    it('fails the same way on shapes only a crafted file has', () => {
      const cases: EncryptOptions[] = [
        // Object.prototype answers HASHES['constructor'], so the check passes
        // and createHash throws later.
        { editXml: (x) => x.replace('hashAlgorithm="SHA512" saltValue', 'hashAlgorithm="constructor" saltValue') },
        { editXml: (x) => x.replace(/(<p:encryptedKey [^>]*)saltValue="[^"]*"/, '$1saltValue="QUJD"') },
        { editXml: (x) => x.replace(/(<p:encryptedKey [^>]*)saltValue="[^"]*"/, '$1saltValue="  A*A=AAAAAAAAAAAAAAAAAAAAAA= "') },
        { editXml: (x) => x.replace(/encryptedKeyValue="[^"]*"/, 'encryptedKeyValue="AAAA"') },
        { editXml: (x) => x.replace(/encryptedVerifierHashValue="[^"]*"/, 'encryptedVerifierHashValue=""') },
        { editXml: (x) => x.replace('<keyEncryptors>', '<keyEncryptors><keyEncryptor uri="urn:other"/>') },
      ]
      for (const options of cases) same(locked(options), OPTIONS, PASSWORD)
    })

    it('fails the same way on an OLE file that is not a workbook', () => {
      const lookalike = new Uint8Array(1024)
      lookalike.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
      expect(err(same(lookalike, OPTIONS, PASSWORD))).toMatchObject({ kind: 'error', stage: 'decrypt' })
      const plain = workbookFromRows([...headerRows(), ...defaultBody()])
      err(same(plain, OPTIONS, PASSWORD))
    })
  })
})

describe('where the Rust pipeline deliberately differs', () => {
  it('refuses an amount past what i128 sen hold, which bigint would carry on with', () => {
    const body = defaultBody()
    body[0] = { ...body[0], 18: '9'.repeat(40) }
    const workbook = workbookFromRows([...headerRows(), ...body])
    expect('statement' in viaTypeScript(workbook, null, null)).toBe(true)
    expect(err(viaRust(workbook, null, null))).toEqual({
      kind: 'error',
      stage: 'read',
      message: 'Amount is too large to hold exactly',
    })
  })

  it('refuses a DOCTYPE, whose entities fast-xml-parser would expand', () => {
    const base = sheetParts([...headerRows(), ...defaultBody()])['xl/worksheets/sheet1.xml']
    const workbook = zipParts({ 'xl/worksheets/sheet1.xml': base.replace('<worksheet', '<!DOCTYPE w><worksheet') })
    expect('statement' in viaTypeScript(workbook, null, null)).toBe(true)
    expect(err(viaRust(workbook, null, null)).message).toBe('DOCTYPE is not supported')
  })
})

describe('firstDifference, which scripts/emas-statement.ts prints', () => {
  const outcome = () => ok(viaTypeScript(EVERY_RULE_WORKBOOK, null, OPTIONS))

  it('names where two results part, and never what either says', () => {
    const changed = outcome()
    changed.conversion!.entries[4] = { ...changed.conversion!.entries[4], description: 'RAHASIA BANGET' }
    const found = firstDifference(outcome(), changed)
    expect(found).toMatch(/^\$\.conversion\.entries\[4\]\.description: string\(\d+\) vs string\(14\)$/)
    expect(found).not.toContain('RAHASIA')
  })

  it('catches what toStrictEqual catches: a bigint, a Date, -0, a missing key and an extra one', () => {
    const base = outcome()
    const variants: Array<(o: ReturnType<typeof outcome>) => void> = [
      (o) => { o.statement.rows[1].amountOut += 1n },
      (o) => { o.statement.rows[1].occurredAt = new Date(o.statement.rows[1].occurredAt.getTime() + 1) },
      (o) => { o.statement.rows[1].no = -0 },
      (o) => { delete (o.conversion!.entries[0] as { note?: unknown }).note },
      (o) => { Object.assign(o.conversion!.entries[0], { feeParentId: 'x' }) },
      (o) => { o.conversion!.review.push(o.conversion!.review[0]) },
    ]
    for (const change of variants) {
      const other = outcome()
      change(other)
      expect(firstDifference(base, other)).not.toBeNull()
    }
  })
})
