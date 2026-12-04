import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CalendarDate } from '@/lib/datetime'
import { UnsupportedWorkbookError, WrongPasswordError } from '@/lib/xlsx/encrypted'
import type { Classification } from './classify'
import { StatementParseError, type ParsedStatement, type StatementRow } from './mandiri-xlsx'
import type { ConversionOptions, ConversionResult } from './to-ledger'

/**
 * The Rust build of the statement pipeline (crates/fifofun-statement, ADR
 * 0011), behind `STATEMENT_PARSER=rust`.
 *
 * The WebAssembly does decryption, reading and conversion in one call, and
 * `importStatement` asks for them at two moments: the file is read before the
 * household's accounts are loaded, and converted after. So a workbook is a
 * handle here rather than bytes. Opening an encrypted one runs the call
 * straight away, which is what surfaces a wrong password at the same point the
 * TypeScript decryption would; the statement it read is kept for the parse
 * step. Conversion runs the call again with the options, which for an
 * encrypted file repeats the key derivation, a deliberate trade for keeping
 * the module's surface to a single function.
 *
 * Errors come back as the same classes with the same messages, so the caller
 * handles them exactly as it handles the TypeScript ones.
 */

/**
 * Relative to the project root, which is the working directory in dev, in
 * tests and on Vercel. `next.config.ts` traces it into the upload route.
 */
export const STATEMENT_WASM_PATH = 'src/lib/statement/wasm/fifofun_statement.wasm'

/**
 * The module's own exports. It imports nothing and is driven over the plain
 * WebAssembly ABI: copy the inputs in with `alloc`, call `run_import`, which
 * frees them, and read the JSON answer it leaves behind.
 */
interface StatementModule {
  memory: WebAssembly.Memory
  alloc(len: number): number
  run_import(bytes: number, bytesLen: number, password: number, passwordLen: number, options: number, optionsLen: number): void
  result_ptr(): number
  result_len(): number
}

let instance: StatementModule | null = null

function load(): StatementModule {
  if (!instance) {
    const compiled = new WebAssembly.Module(readFileSync(join(process.cwd(), STATEMENT_WASM_PATH)))
    instance = new WebAssembly.Instance(compiled, {}).exports as unknown as StatementModule
  }
  return instance
}

function copyIn(wasm: StatementModule, bytes: Uint8Array): number {
  const ptr = wasm.alloc(bytes.length)
  // Read the buffer after alloc: growing memory replaces it.
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes)
  return ptr
}

function runImport(bytes: Uint8Array, password: string | null, optionsJson: string): string {
  const wasm = load()
  const options = new TextEncoder().encode(optionsJson)
  const secret = password === null ? null : new TextEncoder().encode(password)
  try {
    const bytesPtr = copyIn(wasm, bytes)
    const passwordPtr = secret ? copyIn(wasm, secret) : 0
    const optionsPtr = copyIn(wasm, options)
    // The module takes ownership of all three, and wipes the password once the
    // key is derived.
    wasm.run_import(bytesPtr, bytes.length, passwordPtr, secret?.length ?? 0, optionsPtr, options.length)
  } catch (error) {
    // A trap means a bug in the Rust, and an instance that trapped mid-call
    // may be left inconsistent, so the next call starts from a fresh one.
    instance = null
    throw error
  } finally {
    secret?.fill(0)
  }
  return new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()))
}

interface WireDate {
  year: number
  month: number
  day: number
}

interface WireRow {
  no: string | null
  sheetRow: number
  occurredAt: number
  date: WireDate
  hasTime: boolean
  description: string
  lines: string[]
  amountIn: string
  amountOut: string
  balanceAfter: string
}

interface WireStatement {
  header: Record<string, unknown> & {
    periodStart: WireDate
    periodEnd: WireDate
    issuedOn: WireDate | null
    openingBalance: string
    totalIn: string
    totalOut: string
    closingBalance: string
  }
  rows: WireRow[]
  reconciliation: {
    ok: boolean
    issues: Array<{ kind: string; message: string; sheetRow?: number; expected: string; actual: string }>
    sumIn: string
    sumOut: string
  }
}

interface WireEntry {
  id: string
  occurredAt: number
  description: string
  amount: string
  cashflow: string
  categoryId: null
  fromAccountId: string | null
  toAccountId: string | null
  source: 'xlsx'
  externalRef: string | null
  note: string | null
  feeParentId?: string
}

interface WireConversion {
  entries: WireEntry[]
  review: ConversionResult['review']
  passThroughIds: string[]
  classifications: Classification[]
  walletCoverage: ConversionResult['walletCoverage']
}

type WireError =
  | { kind: 'wrong-password'; message: string }
  | { kind: 'unsupported-workbook'; message: string }
  | { kind: 'parse'; message: string }
  | { kind: 'error'; stage: 'decrypt' | 'read'; message: string }
  | { kind: 'invalid-options'; message: string }

type WireResult =
  | { ok: true; result: { statement: WireStatement; conversion: WireConversion | null } }
  | { ok: false; error: WireError }

/** The error the TypeScript pipeline would have thrown at that point. */
function toError(error: WireError): Error {
  switch (error.kind) {
    case 'wrong-password':
      return new WrongPasswordError()
    case 'unsupported-workbook':
      return new UnsupportedWorkbookError(error.message)
    case 'parse':
      return new StatementParseError(error.message)
    default:
      return new Error(error.message)
  }
}

function calendarDate(date: WireDate): CalendarDate {
  return { year: date.year, month: date.month, day: date.day }
}

function toRow(row: WireRow): StatementRow {
  return {
    // Carried as text: Math.round of a stored number can be -0 or Infinity.
    no: row.no === null ? null : Number(row.no),
    sheetRow: row.sheetRow,
    occurredAt: new Date(row.occurredAt),
    date: calendarDate(row.date),
    hasTime: row.hasTime,
    description: row.description,
    lines: row.lines,
    amountIn: BigInt(row.amountIn),
    amountOut: BigInt(row.amountOut),
    balanceAfter: BigInt(row.balanceAfter),
  }
}

function toStatement(wire: WireStatement): ParsedStatement {
  const h = wire.header
  return {
    header: {
      accountHolder: h.accountHolder as string,
      branch: h.branch as string,
      productName: h.productName as string,
      accountNumber: h.accountNumber as string,
      currency: h.currency as string,
      periodStart: calendarDate(h.periodStart),
      periodEnd: calendarDate(h.periodEnd),
      issuedOn: h.issuedOn === null ? null : calendarDate(h.issuedOn),
      openingBalance: BigInt(h.openingBalance),
      totalIn: BigInt(h.totalIn),
      totalOut: BigInt(h.totalOut),
      closingBalance: BigInt(h.closingBalance),
    },
    rows: wire.rows.map(toRow),
    reconciliation: {
      ok: wire.reconciliation.ok,
      issues: wire.reconciliation.issues.map(({ kind, message, sheetRow, expected, actual }) => ({
        kind: kind as ParsedStatement['reconciliation']['issues'][number]['kind'],
        message,
        ...(sheetRow === undefined ? {} : { sheetRow }),
        expected: BigInt(expected),
        actual: BigInt(actual),
      })),
      sumIn: BigInt(wire.reconciliation.sumIn),
      sumOut: BigInt(wire.reconciliation.sumOut),
    },
  }
}

function toConversion(wire: WireConversion): ConversionResult {
  return {
    entries: wire.entries.map(({ occurredAt, amount, feeParentId, cashflow, ...rest }) => ({
      ...rest,
      cashflow: cashflow as ConversionResult['entries'][number]['cashflow'],
      occurredAt: new Date(occurredAt),
      amount: BigInt(amount),
      // Set only on a linked fee, as statementToLedger does.
      ...(feeParentId === undefined ? {} : { feeParentId }),
    })),
    review: wire.review,
    passThroughIds: wire.passThroughIds,
    classifications: wire.classifications,
    walletCoverage: wire.walletCoverage,
  }
}

function call(bytes: Uint8Array, password: string | null, options: ConversionOptions | null): WireResult {
  return JSON.parse(runImport(bytes, password, JSON.stringify(options))) as WireResult
}

type Outcome = { ok: true; statement: ParsedStatement } | { ok: false; error: Error }

/** A workbook as the Rust reader holds it. Built only by the two functions below. */
export interface RustWorkbook {
  readonly bytes: Uint8Array
  readonly password: string | null
  outcome?: Outcome
}

/** A plain .xlsx. Nothing runs until it is parsed. */
export function plainWorkbookRust(bytes: Uint8Array): RustWorkbook {
  return { bytes, password: null }
}

/**
 * Opens a password-protected workbook, throwing what `decryptWorkbook` throws:
 * WrongPasswordError, UnsupportedWorkbookError, or a plain Error for a file
 * that breaks the container itself.
 */
export function decryptWorkbookRust(bytes: Uint8Array, password: string): RustWorkbook {
  const workbook: RustWorkbook = { bytes, password }
  const answer = call(bytes, password, null)
  if (answer.ok) {
    workbook.outcome = { ok: true, statement: toStatement(answer.result.statement) }
  } else if (answer.error.kind === 'error' && answer.error.stage === 'read') {
    workbook.outcome = { ok: false, error: toError(answer.error) }
  } else if (answer.error.kind === 'parse') {
    workbook.outcome = { ok: false, error: toError(answer.error) }
  } else {
    throw toError(answer.error)
  }
  return workbook
}

/** `parseMandiriStatement(readXlsx(workbook))`, with the same errors. */
export function parseStatementRust(workbook: RustWorkbook): ParsedStatement {
  if (!workbook.outcome) {
    const answer = call(workbook.bytes, workbook.password, null)
    workbook.outcome = answer.ok
      ? { ok: true, statement: toStatement(answer.result.statement) }
      : { ok: false, error: toError(answer.error) }
  }
  if (!workbook.outcome.ok) throw workbook.outcome.error
  return workbook.outcome.statement
}

/** `statementToLedger` over the statement this workbook holds. */
export function statementToLedgerRust(workbook: RustWorkbook, options: ConversionOptions): ConversionResult {
  const answer = call(workbook.bytes, workbook.password, options)
  if (!answer.ok) throw toError(answer.error)
  if (!answer.result.conversion) throw new Error('The Rust reader returned no conversion')
  return toConversion(answer.result.conversion)
}
