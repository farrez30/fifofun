import { sql, type Scope } from '@/db/query'
import { firstMatch, type Rule } from '@/lib/ledger/rules'
import { ruleAgreesWithDirection } from '@/lib/ledger/direction'
import type { CashflowType } from '@/lib/ledger/types'
import { dedupeKeyFor, isMoney, type DetailItem, type IngestItem, type MoneyItem } from './contract'
import { accountForHint, accountForNote, DETAIL_WINDOW_MS, TWIN_WINDOW_MS, twinOf, type NamedAccount } from './match'

/**
 * Writing what Agent OS pushed (ADR 0012).
 *
 * Every money item becomes exactly one outcome, and resending the same batch
 * changes nothing: the dedupe key is the bank reference, and a row that was
 * folded into its statement twin is still stored (soft-deleted, pointing at
 * the twin) so the key stays taken.
 *
 * A row lands with `needs_review` and, when it is recent, a question. Older
 * rows from a first backfill are filed quietly for the review screen instead,
 * because two hundred questions about last August are not a feature.
 */

/** Only rows this recent are asked about in chat. */
export const ASK_WITHIN_MS = 72 * 60 * 60 * 1000

export type ItemResult = 'inserted' | 'merged' | 'duplicate' | 'skipped' | 'attached' | 'unmatched' | 'error'

export interface ItemOutcome {
  index: number
  source: string
  ref: string
  result: ItemResult
  reason?: string
}

export interface IngestResult {
  outcomes: ItemOutcome[]
  /** Prompts created by this run, to be sent once the writes are committed. */
  promptIds: string[]
}

interface Context {
  householdId: string
  accounts: NamedAccount[]
  rules: Rule[]
  transferCategoryId: string | null
  /** Leaf spending and bills categories by lower-case name, for Agent OS's hint. */
  outgoing: Map<string, { id: string; cashflow: CashflowType }>
  now: number
}

function toSen(rupiah: number): bigint {
  return BigInt(rupiah) * 100n
}

/** What the row says it is, for rules and for people. Never a number from the email. */
function describe(item: MoneyItem): { description: string; raw: string } {
  const who = item.merchant.trim()
  const note = item.note.trim()
  const description = who || note || `Transaksi ${item.source.toUpperCase()}`
  const raw = [who, note].filter(Boolean).join(' - ') || description
  return { description, raw }
}

/*
  Agent OS guesses in its own eleven words (Food, Groceries, Bills). The
  household's names differ, so each hint lists the names it may mean, most
  likely first; the first one the household actually has wins. This is only
  ever a first guess: the row stays in review and the question still asks.
*/
const HINT_NAMES: Record<string, string[]> = {
  food: ['makan/minum', 'makan', 'jajan', 'makanan'],
  groceries: ['belanja harian', 'kebutuhan rumah', 'groceries'],
  transport: ['bensin', 'transportasi', 'transport'],
  bills: ['tagihan', 'listrik', 'internet', 'pulsa'],
  subscriptions: ['langganan', 'subscriptions', 'google workspace'],
  shopping: ['belanja online', 'belanja'],
  health: ['kesehatan', 'obat'],
  services: ['barbershop & salon', 'jasa', 'laundry'],
}

function hintedCategory(ctx: Context, hint: string | undefined): { id: string; cashflow: CashflowType } | null {
  for (const name of HINT_NAMES[(hint ?? '').toLowerCase()] ?? []) {
    const found = ctx.outgoing.get(name)
    if (found) return found
  }
  return null
}

async function loadContext(db: Scope, householdId: string, now: number): Promise<Context> {
  const accounts = await db.rows<{ id: string; key: string | null; name: string }>(sql`
    SELECT id, key, name FROM public.accounts
    WHERE household_id = ${householdId} AND archived_at IS NULL`)

  const ruleRows = await db.rows<Record<string, unknown>>(sql`
    SELECT r.id, r.priority, r.match_type, r.pattern, r.cashflow, r.category_id, r.hit_count
    FROM public.categorization_rules r
    LEFT JOIN public.categories c ON c.id = r.category_id
    WHERE r.household_id = ${householdId} AND r.auto_apply = true
      AND (r.category_id IS NULL OR c.archived_at IS NULL)`)
  const rules: Rule[] = ruleRows.map((row) => ({
    id: row.id as string,
    priority: row.priority as number,
    matchType: row.match_type as Rule['matchType'],
    pattern: row.pattern as string,
    cashflow: (row.cashflow as CashflowType | null) ?? null,
    categoryId: (row.category_id as string | null) ?? null,
    autoApply: true,
    hitCount: (row.hit_count as number) ?? 0,
  }))

  // The household's own transfer category (named "Antar Account" by the seed,
  // but found by its cashflow so a rename does not lose it).
  const transfer = await db.maybeOne<{ id: string }>(sql`
    SELECT id FROM public.categories
    WHERE household_id = ${householdId} AND cashflow = 'transfer' AND archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.categories k WHERE k.parent_id = categories.id)
    ORDER BY sort_order, name LIMIT 1`)

  const leaves = await db.rows<{ id: string; name: string; cashflow: CashflowType }>(sql`
    SELECT c.id, c.name, c.cashflow FROM public.categories c
    WHERE c.household_id = ${householdId} AND c.archived_at IS NULL AND c.cashflow IN ('spending', 'bills')
      AND NOT EXISTS (SELECT 1 FROM public.categories k WHERE k.parent_id = c.id AND k.archived_at IS NULL)`)
  const outgoing = new Map(leaves.map((c) => [c.name.toLowerCase(), { id: c.id, cashflow: c.cashflow }]))

  return { householdId, accounts, rules, transferCategoryId: transfer?.id ?? null, outgoing, now }
}

/**
 * The statement row that already reports this movement, if exactly one does
 * and no other email has claimed it.
 */
async function statementTwin(db: Scope, ctx: Context, item: MoneyItem, accountId: string, at: Date): Promise<string | null> {
  const side = item.kind === 'income' ? sql`to_account_id` : sql`from_account_id`
  const from = new Date(at.getTime() - TWIN_WINDOW_MS).toISOString()
  const to = new Date(at.getTime() + TWIN_WINDOW_MS).toISOString()
  const rows = await db.rows<{ id: string; occurred_at: string; amount: string }>(sql`
    SELECT t.id, t.occurred_at, t.amount::text AS amount FROM public.transactions t
    WHERE t.household_id = ${ctx.householdId} AND t.source = 'xlsx' AND t.deleted_at IS NULL
      AND ${side} = ${accountId} AND t.amount = ${toSen(item.amount).toString()}
      AND t.occurred_at BETWEEN ${from} AND ${to}
      AND NOT EXISTS (
        SELECT 1 FROM public.transactions e
        WHERE e.household_id = t.household_id AND e.source = 'email' AND e.duplicate_of = t.id)`)
  const twin = twinOf(
    { id: '', occurredAt: at, amount: toSen(item.amount) },
    rows.map((row) => ({ id: row.id, occurredAt: new Date(row.occurred_at), amount: BigInt(row.amount) })),
  )
  return twin.kind === 'one' ? twin.id : null
}

async function writeMoney(db: Scope, ctx: Context, index: number, item: MoneyItem, promptIds: string[]): Promise<ItemOutcome> {
  const outcome = (result: ItemResult, reason?: string): ItemOutcome => ({ index, source: item.source, ref: item.ref, result, reason })

  // A failed payment moved nothing.
  if (item.status === 'failed') return outcome('skipped', 'status failed')

  const bank = ctx.accounts.find((account) => account.key === item.source)
  if (!bank) return outcome('error', `no account with import key ${item.source}`)

  const dedupeKey = dedupeKeyFor(item)
  const known = await db.maybeOne<{ id: string }>(sql`
    SELECT id FROM public.transactions WHERE household_id = ${ctx.householdId} AND dedupe_key = ${dedupeKey}`)
  if (known) return outcome('duplicate')

  const at = new Date(item.ts)
  const amount = toSen(item.amount)
  const { description, raw } = describe(item)
  const note = item.note.trim() || null

  const twin = await statementTwin(db, ctx, item, bank.id, at)
  if (twin) {
    // The statement already has this movement. Keep the email as the audit
    // trail behind it, and give the statement row the payer's own note, which
    // the statement truncates or drops.
    await db.rows(sql`
      UPDATE public.transactions SET note = ${note}, updated_at = now()
      WHERE id = ${twin} AND note IS NULL AND ${note}::text IS NOT NULL`)
    await insertRow(db, ctx, {
      at, description, raw, amount, note, dedupeKey, ref: item.ref,
      cashflow: 'spending', from: bank.id, to: null, categoryId: null,
      deletedTwin: twin,
    })
    return outcome('merged')
  }

  let cashflow: CashflowType
  let from: string | null = bank.id
  let to: string | null = null
  let categoryId: string | null = null
  let ask: 'category' | 'account' | null = 'category'

  if (item.kind === 'income') {
    cashflow = 'income'
    from = null
    to = bank.id
  } else if (item.kind === 'transfer') {
    // A hint names the other side outright; the note is only read without one.
    to = item.to_hint
      ? accountForHint(item.to_hint, ctx.accounts, bank.id)
      : accountForNote(item.note, ctx.accounts, bank.id)
    if (to) {
      cashflow = 'transfer'
      categoryId = ctx.transferCategoryId
      ask = null
    } else {
      // The constraint wants both sides of a transfer; until a person names
      // the destination this is money that left the bank, and that is what
      // it is filed as.
      cashflow = 'spending'
      ask = 'account'
    }
  } else {
    cashflow = 'spending'
  }

  if (ask === 'category') {
    const rule = firstMatch(ctx.rules, { description, rawDescription: raw })
    if (rule && rule.categoryId && (rule.cashflow === null || ruleAgreesWithDirection(rule.cashflow, cashflow))) {
      categoryId = rule.categoryId
      if (rule.cashflow) cashflow = rule.cashflow
    } else if (item.kind === 'expense') {
      const hinted = hintedCategory(ctx, item.category_hint)
      if (hinted) {
        categoryId = hinted.id
        cashflow = hinted.cashflow
      }
    }
  }

  const id = await insertRow(db, ctx, {
    at, description, raw, amount, note, dedupeKey, ref: item.ref,
    cashflow, from, to, categoryId, deletedTwin: null,
    reviewed: ask === null,
  })
  if (!id) return outcome('duplicate')

  if (ask && ctx.now - item.ts <= ASK_WITHIN_MS) {
    const prompt = await db.one<{ id: string }>(sql`
      INSERT INTO public.category_prompts (household_id, transaction_id, kind)
      VALUES (${ctx.householdId}, ${id}, ${ask})
      RETURNING id`)
    promptIds.push(prompt.id)
  }
  return outcome('inserted')
}

interface NewRow {
  at: Date
  description: string
  raw: string
  amount: bigint
  note: string | null
  dedupeKey: string
  ref: string
  cashflow: CashflowType
  from: string | null
  to: string | null
  categoryId: string | null
  /** Set when the row is born merged into this statement row. */
  deletedTwin: string | null
  reviewed?: boolean
}

async function insertRow(db: Scope, ctx: Context, row: NewRow): Promise<string | null> {
  const merged = row.deletedTwin !== null
  const inserted = await db.maybeOne<{ id: string }>(sql`
    INSERT INTO public.transactions (
      household_id, occurred_at, description, amount, cashflow, category_id,
      from_account_id, to_account_id, source, external_ref, dedupe_key, note,
      needs_review, confirmed_at, raw_description, duplicate_of, deleted_at
    ) VALUES (
      ${ctx.householdId}, ${row.at.toISOString()}, ${row.description}, ${row.amount.toString()},
      ${row.cashflow}, ${row.categoryId}, ${row.from}, ${row.to}, 'email', ${row.ref},
      ${row.dedupeKey}, ${row.note}, ${!merged && !row.reviewed}, ${row.reviewed ? new Date(ctx.now).toISOString() : null},
      ${row.raw}, ${row.deletedTwin}, ${merged ? new Date(ctx.now).toISOString() : null}
    )
    ON CONFLICT (household_id, dedupe_key) DO NOTHING
    RETURNING id`)
  return inserted?.id ?? null
}

async function writeDetail(db: Scope, ctx: Context, index: number, item: DetailItem): Promise<ItemOutcome> {
  const outcome = (result: ItemResult, reason?: string): ItemOutcome => ({ index, source: item.source, ref: item.ref, result, reason })
  if (item.status === 'failed') return outcome('skipped', 'status failed')

  const title = item.merchant.trim() || item.source.toUpperCase()
  const inserted = await db.maybeOne<{ id: string }>(sql`
    INSERT INTO public.transaction_details (household_id, source, ref, occurred_at, amount, title, body)
    VALUES (${ctx.householdId}, ${item.source}, ${item.ref}, ${new Date(item.ts).toISOString()},
            ${toSen(item.amount).toString()}, ${title}, ${item.note.trim() || null})
    ON CONFLICT (household_id, source, ref) DO NOTHING
    RETURNING id`)
  if (!inserted) return outcome('duplicate')
  return outcome('unmatched')
}

/**
 * Ties receipts that have no row yet to the one row they describe.
 *
 * Run after every ingest and every statement import, because either side can
 * arrive first: a Flip receipt lands before the bank email, a PLN token after
 * the statement. Only a single candidate is taken; a receipt with two equal
 * payments around it stays loose rather than sitting on the wrong one.
 */
export async function attachDetails(db: Scope, householdId: string): Promise<number> {
  const loose = await db.rows<{ id: string; source: DetailItem['source']; occurred_at: string; amount: string }>(sql`
    SELECT id, source, occurred_at, amount::text AS amount FROM public.transaction_details
    WHERE household_id = ${householdId} AND transaction_id IS NULL
      AND occurred_at > now() - interval '120 days'`)
  let attached = 0
  for (const detail of loose) {
    const at = new Date(detail.occurred_at)
    const window = DETAIL_WINDOW_MS[detail.source]
    const rows = await db.rows<{ id: string; occurred_at: string; amount: string }>(sql`
      SELECT t.id, t.occurred_at, t.amount::text AS amount FROM public.transactions t
      WHERE t.household_id = ${householdId} AND t.deleted_at IS NULL
        AND t.from_account_id IS NOT NULL AND t.amount = ${detail.amount}
        AND t.occurred_at BETWEEN ${new Date(at.getTime() - window).toISOString()}
                              AND ${new Date(at.getTime() + window).toISOString()}`)
    const twin = twinOf(
      { id: detail.id, occurredAt: at, amount: BigInt(detail.amount) },
      rows.map((row) => ({ id: row.id, occurredAt: new Date(row.occurred_at), amount: BigInt(row.amount) })),
      window,
    )
    if (twin.kind !== 'one') continue
    const done = await db.rows(sql`
      UPDATE public.transaction_details SET transaction_id = ${twin.id}
      WHERE id = ${detail.id} AND transaction_id IS NULL RETURNING id`)
    attached += done.length
  }
  return attached
}

export async function ingest(db: Scope, householdId: string, items: { index: number; item: IngestItem }[], now = Date.now()): Promise<IngestResult> {
  const ctx = await loadContext(db, householdId, now)
  const outcomes: ItemOutcome[] = []
  const promptIds: string[] = []

  // Money first, so receipts in the same batch find the rows they describe.
  const ordered = [...items].sort((a, b) => Number(isMoney(b.item)) - Number(isMoney(a.item)) || a.index - b.index)
  for (const { index, item } of ordered) {
    try {
      outcomes.push(
        isMoney(item) ? await writeMoney(db, ctx, index, item, promptIds) : await writeDetail(db, ctx, index, item),
      )
    } catch (error) {
      // One bad row costs that row. The message can carry values; the name cannot.
      console.error('[ingest] item failed', item.source, error instanceof Error ? error.name : 'unknown')
      outcomes.push({ index, source: item.source, ref: item.ref, result: 'error', reason: 'write failed' })
    }
  }

  const attached = await attachDetails(db, householdId)
  if (attached > 0) {
    const nowAttached = await db.rows<{ source: string; ref: string }>(sql`
      SELECT source, ref FROM public.transaction_details
      WHERE household_id = ${householdId} AND transaction_id IS NOT NULL`)
    const keys = new Set(nowAttached.map((row) => `${row.source}:${row.ref}`))
    for (const outcome of outcomes) {
      if (outcome.result === 'unmatched' && keys.has(`${outcome.source}:${outcome.ref}`)) outcome.result = 'attached'
    }
  }

  outcomes.sort((a, b) => a.index - b.index)
  return { outcomes, promptIds }
}
