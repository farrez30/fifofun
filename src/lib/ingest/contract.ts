import { z } from 'zod'

/**
 * What Agent OS sends to `POST /api/impor/email` (ADR 0012).
 *
 * Agent OS reads the owner's bank and receipt emails on the VPS and pushes
 * what it parsed; this file is the whole agreement between the two repos.
 * Agent OS keeps a copy of the same fixtures (`ingest-contract.json` in both
 * repos) so a change on either side fails a test on that side first.
 *
 * Rules the shape enforces rather than trusts:
 *
 *   - Only `mandiri` and `bca` move money. Receipts (`flip`, `pln`, `esb`,
 *     `shopee`) are `detail` and never become a transaction, because the bank
 *     or wallet row already is the movement.
 *   - `amount` is whole rupiah, positive. This side converts to sen.
 *   - `ts` is epoch milliseconds; Agent OS already turned WIB into an instant.
 *   - No account numbers, card numbers or customer numbers ever appear. The
 *     sender strips them; the length caps here make a dump of the raw email
 *     fail validation instead of landing in a note.
 */

export const MONEY_SOURCES = ['mandiri', 'bca'] as const
export const DETAIL_SOURCES = ['flip', 'pln', 'esb', 'shopee'] as const

export type MoneySource = (typeof MONEY_SOURCES)[number]
export type DetailSource = (typeof DETAIL_SOURCES)[number]

const text = (max: number) => z.string().trim().max(max)

const base = {
  ref: z.string().regex(/^[A-Za-z0-9._:-]{4,80}$/),
  ts: z.number().int().min(Date.UTC(2020, 0, 1)).max(Date.UTC(2100, 0, 1)),
  amount: z.number().int().positive().max(1_000_000_000_000),
  merchant: text(120).default(''),
  note: text(200).default(''),
  status: z.enum(['ok', 'failed']).default('ok'),
}

const moneyItem = z.object({
  ...base,
  source: z.enum(MONEY_SOURCES),
  /** `transfer` is between the owner's own accounts, including a wallet top-up. */
  kind: z.enum(['expense', 'income', 'transfer']),
  /** Agent OS's own category guess, in its words (Food, Bills, E-wallet). Only a hint. */
  category_hint: text(40).optional(),
  /** For a transfer: the other side by name (GoPay, DANA, e-money, Bank Jago). Never a number. */
  to_hint: text(60).optional(),
})

const detailItem = z.object({
  ...base,
  source: z.enum(DETAIL_SOURCES),
  kind: z.literal('detail'),
})

export const ingestItem = z.discriminatedUnion('source', [
  moneyItem.extend({ source: z.literal('mandiri') }),
  moneyItem.extend({ source: z.literal('bca') }),
  detailItem.extend({ source: z.literal('flip') }),
  detailItem.extend({ source: z.literal('pln') }),
  detailItem.extend({ source: z.literal('esb') }),
  detailItem.extend({ source: z.literal('shopee') }),
])

export const ingestPayload = z.object({
  items: z.array(z.unknown()).min(1).max(500),
})

export type IngestItem = z.infer<typeof ingestItem>
export type MoneyItem = Extract<IngestItem, { kind: 'expense' | 'income' | 'transfer' }>
export type DetailItem = Extract<IngestItem, { kind: 'detail' }>

export function isMoney(item: IngestItem): item is MoneyItem {
  return item.kind !== 'detail'
}

/**
 * Validates item by item rather than all or nothing.
 *
 * One email in a new template should cost that email, not the whole batch:
 * Agent OS sends up to a week at a time, and rejecting the lot because of one
 * unfamiliar row would hold back every other transaction until a person
 * noticed. The rejects come back with their index so the sender can log them.
 */
export function parseItems(raw: unknown[]): {
  items: { index: number; item: IngestItem }[]
  rejected: { index: number; reason: string }[]
} {
  const items: { index: number; item: IngestItem }[] = []
  const rejected: { index: number; reason: string }[] = []
  raw.forEach((value, index) => {
    const parsed = ingestItem.safeParse(value)
    if (parsed.success) items.push({ index, item: parsed.data })
    else {
      const issue = parsed.error.issues[0]
      rejected.push({ index, reason: `${issue?.path.join('.') || 'item'}: ${issue?.message ?? 'invalid'}` })
    }
  })
  return { items, rejected }
}

/** The dedupe key a pushed item is stored under. Stable across resends. */
export function dedupeKeyFor(item: MoneyItem): string {
  return `agentos:${item.source}:${item.ref}`
}
