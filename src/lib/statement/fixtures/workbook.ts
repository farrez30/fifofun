import { createCipheriv, createHash } from 'node:crypto'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { formatJakarta } from '@/lib/datetime'
import { formatIdr, parseIdAmount } from '@/lib/money'
import { FOOTER, headerRows, type HeaderOverrides, type RowSpec } from './statement-sheet'

/**
 * Real workbook bytes for the tests that need the whole pipeline, from the
 * ZIP up: a statement sheet written as .xlsx XML, and that workbook encrypted
 * the way Excel does it (ECMA-376 Agile, inside an OLE container).
 *
 * Nothing random: every salt and key is derived from a label, so a failing
 * case fails the same way on the next run.
 */

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function columnLabel(index: number): string {
  let label = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label
  }
  return label
}

export interface SheetXmlOptions {
  /** Text through sharedStrings.xml, as Excel writes it, rather than inline. */
  shared?: boolean
}

/** A worksheet part and, when asked for, its shared strings part. */
export function sheetParts(spec: RowSpec[], options: SheetXmlOptions = {}): Record<string, string> {
  const strings: string[] = []
  const rows = spec
    .map((row, r) => {
      const cells = Object.entries(row)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([key, value]) => {
          const ref = `${columnLabel(Number(key))}${r + 1}`
          if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
          if (options.shared) {
            strings.push(value)
            return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`
          }
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
        })
        .join('')
      return `<row r="${r + 1}">${cells}</row>`
    })
    .join('')
  const parts: Record<string, string> = {
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells></worksheet>`,
  }
  if (options.shared) {
    const items = strings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('')
    parts['xl/sharedStrings.xml'] = `<sst count="${strings.length}" uniqueCount="${strings.length}">${items}</sst>`
  }
  return parts
}

/** Zips parts given as text (or raw bytes) into an .xlsx. */
export function zipParts(parts: Record<string, string | Uint8Array>): Uint8Array {
  const zippable: Zippable = {}
  for (const [path, content] of Object.entries(parts)) {
    zippable[path] = typeof content === 'string' ? strToU8(content) : content
  }
  return zipSync(zippable)
}

export function workbookFromRows(spec: RowSpec[], options: SheetXmlOptions = {}): Uint8Array {
  return zipParts(sheetParts(spec, options))
}

/** A movement for `statementRows`: when it happened (UTC) and how it reads. */
export interface Movement {
  at: string
  lines: string[]
  in?: string
  out?: string
}

const DATE_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A whole statement sheet around a list of movements, balances and header
 * totals consistent with each other, so it reconciles unless told otherwise.
 */
export function statementRows(movements: Movement[], opening = 1_000_000_00n, overrides: HeaderOverrides = {}): RowSpec[] {
  let balance = opening
  let totalIn = 0n
  let totalOut = 0n
  const body: RowSpec[] = []
  movements.forEach((movement, index) => {
    const amountIn = movement.in ? parseIdAmount(movement.in) : 0n
    const amountOut = movement.out ? parseIdAmount(movement.out) : 0n
    balance += amountIn - amountOut
    totalIn += amountIn
    totalOut += amountOut
    const at = new Date(movement.at)
    const [day, , year] = formatJakarta(at, 'date').split(' ')
    const month = DATE_LABEL[Number(formatJakarta(at, 'iso-date').slice(5, 7)) - 1]
    const row: RowSpec = { 0: index + 1, 4: `${day} ${month} ${year}`, 7: movement.lines.join('\n'), 21: money(balance) }
    if (movement.in) row[15] = movement.in
    if (movement.out) row[18] = movement.out
    body.push(row, { 4: `${formatJakarta(at, 'time')} WIB` })
  })
  body.push(FOOTER)
  return [
    ...headerRows({
      opening: money(opening),
      totalIn: money(totalIn),
      totalOut: money(totalOut),
      closing: money(balance),
      ...overrides,
    }),
    ...body,
  ]
}

function money(sen: bigint): string {
  return formatIdr(sen, { decimals: true, symbol: false })
}

// --- Agile encryption ---------------------------------------------------------

type HashName = 'SHA1' | 'SHA256' | 'SHA384' | 'SHA512'

export interface EncryptOptions {
  spinCount?: number
  keyBits?: 128 | 192 | 256
  hash?: HashName
  /** Declare the package's exact length rather than its block-padded one. */
  exactSize?: boolean
  /** Rewrites the EncryptionInfo XML, to test what the reader refuses. */
  editXml?: (xml: string) => string
  /** Overrides the version bytes at the start of EncryptionInfo. */
  version?: [number, number]
  /** Overrides the declared plaintext size of the package. */
  declaredSize?: bigint
}

const nodeHash = (name: HashName) => name.replace('SHA', 'sha')

function derive(label: string, length: number): Buffer {
  return createHash('sha512').update(`fifofun-fixture:${label}`).digest().subarray(0, length)
}

function digest(hash: HashName, ...parts: Buffer[]): Buffer {
  const h = createHash(nodeHash(hash))
  for (const part of parts) h.update(part)
  return h.digest()
}

function fit(bytes: Buffer, length: number): Buffer {
  const out = Buffer.alloc(length, 0x36)
  bytes.copy(out, 0, 0, Math.min(bytes.length, length))
  return out
}

function padTo16(bytes: Buffer): Buffer {
  const out = Buffer.alloc(Math.ceil(bytes.length / 16) * 16)
  bytes.copy(out)
  return out
}

function encrypt(keyBits: number, key: Buffer, iv: Buffer, data: Buffer): Buffer {
  const cipher = createCipheriv(`aes-${keyBits}-cbc`, key, iv)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(padTo16(data)), cipher.final()])
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

/** Encrypts a plain .xlsx the way Excel does, inside an OLE container. */
export function encryptWorkbook(plain: Uint8Array, password: string, options: EncryptOptions = {}): Uint8Array {
  const { spinCount = 1000, keyBits = 256, hash = 'SHA512' } = options
  const keyBytes = keyBits / 8
  const keySalt = derive('key-salt', 16)
  const passwordSalt = derive('password-salt', 16)
  const secret = derive('secret', keyBytes)
  const verifier = derive('verifier', 16)

  let h = digest(hash, passwordSalt, Buffer.from(password, 'utf16le'))
  for (let i = 0; i < spinCount; i++) h = digest(hash, u32(i), h)
  const keyFor = (block: number[]) => fit(digest(hash, h, Buffer.from(block)), keyBytes)

  const verifierInput = encrypt(keyBits, keyFor([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]), passwordSalt, verifier)
  const verifierValue = encrypt(keyBits, keyFor([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]), passwordSalt, digest(hash, verifier))
  const keyValue = encrypt(keyBits, keyFor([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]), passwordSalt, secret)

  const body = Buffer.from(plain)
  const segments: Buffer[] = []
  for (let offset = 0, index = 0; offset < body.length; offset += 4096, index++) {
    const iv = fit(digest(hash, keySalt, u32(index)), 16)
    segments.push(encrypt(keyBits, secret, iv, body.subarray(offset, offset + 4096)))
  }
  const size = Buffer.alloc(8)
  size.writeBigUInt64LE(options.declaredSize ?? BigInt(body.length))
  const encrypted = Buffer.concat(segments)
  const pkg = Buffer.concat([size, encrypted])

  const hashSize = digest(hash).length
  const params = (salt: Buffer) =>
    `saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${hashSize}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${hash}" saltValue="${salt.toString('base64')}"`
  let xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
    '<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password">' +
    `<keyData ${params(keySalt)}/>` +
    '<keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password">' +
    `<p:encryptedKey spinCount="${spinCount}" ${params(passwordSalt)} encryptedVerifierHashInput="${verifierInput.toString('base64')}" encryptedVerifierHashValue="${verifierValue.toString('base64')}" encryptedKeyValue="${keyValue.toString('base64')}"/>` +
    '</keyEncryptor></keyEncryptors></encryption>'
  if (options.editXml) xml = options.editXml(xml)
  const [major, minor] = options.version ?? [4, 4]
  const info = Buffer.concat([Buffer.from([major, 0, minor, 0, 0x40, 0, 0, 0]), Buffer.from(xml, 'utf8')])

  // The declared stream size, which some writers give unpadded.
  const packageSize = options.exactSize ? 8 + body.length : pkg.length
  return compoundFile([
    { name: 'EncryptionInfo', data: info, size: info.length },
    { name: 'EncryptedPackage', data: pkg, size: packageSize },
  ])
}

// --- A minimal OLE container ----------------------------------------------------

const SECTOR = 512
const END_OF_CHAIN = 0xfffffffe
const FREE = 0xffffffff
const FAT_SECTOR = 0xfffffffd

interface Stream {
  name: string
  data: Buffer
  size: number
}

/**
 * Version 3, 512-byte sectors, every stream in the regular FAT. The mini
 * stream cutoff is written as zero so even small streams stay out of the mini
 * system; the msoffcrypto fixture is what covers that path.
 */
function compoundFile(streams: Stream[]): Uint8Array {
  const sectorsOf = (length: number) => Math.max(1, Math.ceil(length / SECTOR))
  const chains: number[][] = []
  let next = 0
  for (const stream of streams) {
    const count = sectorsOf(stream.data.length)
    chains.push(Array.from({ length: count }, (_, i) => next + i))
    next += count
  }
  const directoryStart = next
  const directorySectors = 1 // four entries of 128 bytes
  next += directorySectors
  let fatSectors = 1
  while (Math.ceil((next + fatSectors) / 128) > fatSectors) fatSectors++
  const fatStart = next
  const total = next + fatSectors

  const fat = new Array<number>(fatSectors * 128).fill(FREE)
  for (const chain of chains) {
    chain.forEach((sector, i) => (fat[sector] = i + 1 < chain.length ? chain[i + 1] : END_OF_CHAIN))
  }
  fat[directoryStart] = END_OF_CHAIN
  for (let i = 0; i < fatSectors; i++) fat[fatStart + i] = FAT_SECTOR

  const file = Buffer.alloc(SECTOR * (total + 1))
  const header = file.subarray(0, SECTOR)
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header)
  header.writeUInt16LE(0x3e, 0x18)
  header.writeUInt16LE(3, 0x1a)
  header.writeUInt16LE(0xfffe, 0x1c)
  header.writeUInt16LE(9, 0x1e)
  header.writeUInt16LE(6, 0x20)
  header.writeUInt32LE(fatSectors, 0x2c)
  header.writeUInt32LE(directoryStart, 0x30)
  header.writeUInt32LE(0, 0x38)
  header.writeUInt32LE(END_OF_CHAIN, 0x3c)
  header.writeUInt32LE(END_OF_CHAIN, 0x44)
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i < fatSectors ? fatStart + i : FREE, 0x4c + i * 4)

  const sectorAt = (sector: number) => file.subarray((sector + 1) * SECTOR, (sector + 2) * SECTOR)
  streams.forEach((stream, s) => {
    chains[s].forEach((sector, i) => stream.data.copy(sectorAt(sector), 0, i * SECTOR, (i + 1) * SECTOR))
  })

  const directory = sectorAt(directoryStart)
  const entry = (index: number, name: string, type: number, start: number, size: number, child: number, right: number) => {
    const e = directory.subarray(index * 128, (index + 1) * 128)
    const encoded = Buffer.from(`${name}\0`, 'utf16le')
    encoded.copy(e)
    e.writeUInt16LE(encoded.length, 0x40)
    e[0x42] = type
    e[0x43] = 1
    e.writeUInt32LE(FREE, 0x44)
    e.writeUInt32LE(right, 0x48)
    e.writeUInt32LE(child, 0x4c)
    e.writeUInt32LE(start, 0x74)
    e.writeUInt32LE(size, 0x78)
  }
  entry(0, 'Root Entry', 5, END_OF_CHAIN, 0, 1, FREE)
  streams.forEach((stream, s) => entry(s + 1, stream.name, 2, chains[s][0], stream.size, FREE, s + 2 <= streams.length ? s + 2 : FREE))

  fat.forEach((value, i) => sectorAt(fatStart + Math.floor(i / 128)).writeUInt32LE(value, (i % 128) * 4))
  return new Uint8Array(file)
}
