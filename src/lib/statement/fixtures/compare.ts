import { readXlsx } from '@/lib/xlsx'
import { decryptWorkbook, UnsupportedWorkbookError, WrongPasswordError } from '@/lib/xlsx/encrypted'
import { parseMandiriStatement, StatementParseError, type ParsedStatement } from '../mandiri-xlsx'
import { decryptWorkbookRust, parseStatementRust, plainWorkbookRust, statementToLedgerRust } from '../rust'
import { statementToLedger, type ConversionOptions, type ConversionResult } from '../to-ledger'

/**
 * Runs a workbook through the TypeScript and the Rust pipelines the way
 * `importStatement` does, so their answers can be compared. Shared by the
 * golden test (rust.test.ts) and scripts/emas-statement.ts.
 */

export type Failure = { kind: string; stage?: 'decrypt' | 'read'; message?: string }
export type Outcome = { statement: ParsedStatement; conversion: ConversionResult | null } | { error: Failure }

function failure(error: unknown, stage: 'decrypt' | 'read'): Failure {
  if (error instanceof WrongPasswordError) return { kind: 'wrong-password', message: error.message }
  if (error instanceof UnsupportedWorkbookError) return { kind: 'unsupported-workbook', message: error.message }
  if (error instanceof StatementParseError) return { kind: 'parse', message: error.message }
  // Their wording is V8's, not ours, so only the kind of failure is compared.
  if (error instanceof TypeError || error instanceof RangeError) return { kind: 'error', stage }
  return { kind: 'error', stage, message: (error as Error).message }
}

export function viaTypeScript(bytes: Uint8Array, password: string | null, options: ConversionOptions | null): Outcome {
  let workbook = bytes
  if (password !== null) {
    try {
      workbook = decryptWorkbook(bytes, password)
    } catch (error) {
      return { error: failure(error, 'decrypt') }
    }
  }
  try {
    const statement = parseMandiriStatement(readXlsx(workbook))
    return { statement, conversion: options ? statementToLedger(statement, options) : null }
  } catch (error) {
    return { error: failure(error, 'read') }
  }
}

export function viaRust(bytes: Uint8Array, password: string | null, options: ConversionOptions | null): Outcome {
  let workbook
  try {
    workbook = password === null ? plainWorkbookRust(bytes) : decryptWorkbookRust(bytes, password)
  } catch (error) {
    return { error: failure(error, 'decrypt') }
  }
  try {
    const statement = parseStatementRust(workbook)
    return { statement, conversion: options ? statementToLedgerRust(workbook, options) : null }
  } catch (error) {
    return { error: failure(error, 'read') }
  }
}

/** Both outcomes, with the Rust message dropped wherever the TypeScript one is not compared. */
export function bothPipelines(bytes: Uint8Array, password: string | null, options: ConversionOptions | null) {
  const expected = viaTypeScript(bytes, password, options)
  const actual = viaRust(bytes, password, options)
  if ('error' in expected && 'error' in actual && expected.error.message === undefined) {
    delete actual.error.message
  }
  return { expected, actual }
}

/** What a value is, never what it says: real statements pass through here. */
export function mask(value: unknown): string {
  if (value === null || value === undefined || typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return `string(${value.length})`
  if (Array.isArray(value)) return `array(${value.length})`
  if (value instanceof Date) return 'Date'
  if (typeof value === 'object') return `object(${Object.keys(value).length} keys)`
  return typeof value
}

/**
 * The JSON path of the first place two values differ, with both sides masked,
 * or null when they are the same. Equality follows toStrictEqual for the
 * shapes the pipelines produce: plain objects, arrays, bigints, Dates and -0.
 */
export function firstDifference(a: unknown, b: unknown, path = '$'): string | null {
  if (Object.is(a, b)) return null
  if (a instanceof Date && b instanceof Date) {
    return Object.is(a.getTime(), b.getTime()) ? null : `${path}: ${mask(a)} vs ${mask(b)}`
  }
  const bothArrays = Array.isArray(a) && Array.isArray(b)
  const bothObjects = !bothArrays && isPlainObject(a) && isPlainObject(b)
  if (bothArrays) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const found = i in a && i in b ? firstDifference(a[i], b[i], `${path}[${i}]`) : `${path}[${i}]: ${mask(a[i])} vs ${mask(b[i])}`
      if (found) return found
    }
    return null
  }
  if (bothObjects) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const at = `${path}.${key}`
      const found =
        key in a && key in b ? firstDifference(a[key], b[key], at) : `${at}: ${key in a ? mask(a[key]) : 'missing'} vs ${key in b ? mask(b[key]) : 'missing'}`
      if (found) return found
    }
    return null
  }
  return `${path}: ${mask(a)} vs ${mask(b)}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}
