import { sql, type Scope } from '@/db/query'
import { directionOf, directionRefusal } from '@/lib/ledger/direction'
import { normalise, suggestPattern } from '@/lib/ledger/rules'
import type { CashflowType } from '@/lib/ledger/types'

/**
 * Answering a question about a pushed row, from any channel (ADR 0012).
 *
 * The bot in every allowed chat and Agent OS (for Hermes) can all answer the
 * same question. The prompt row is locked for the length of one transaction
 * and only an `open` prompt is applied, so the first answer wins and every
 * later one is told what was chosen instead of overwriting it.
 *
 * When the statement arrived first and the email row was folded into its twin,
 * the answer follows `duplicate_of` and lands on the statement row, which is
 * the one the household actually sees.
 */

export type Via = 'telegram' | 'agentos' | 'app'

export type Choice =
  | { type: 'category'; categoryId: string }
  | { type: 'account'; accountId: string }
  /** "Not a transfer after all": turn an account question into a category question. */
  | { type: 'spending' }
  | { type: 'skip' }

export interface PromptMessage {
  chat: string
  message: number
}

export type AnswerResult =
  | { status: 'applied'; label: string; messages: PromptMessage[]; transactionId: string }
  | { status: 'reshaped'; messages: PromptMessage[] }
  | { status: 'skipped'; messages: PromptMessage[] }
  | { status: 'already'; label: string }
  | { status: 'missing' }
  | { status: 'refused'; message: string }

interface PromptRow {
  id: string
  kind: 'category' | 'account'
  status: string
  answered_via: string | null
  transaction_id: string
  messages: PromptMessage[]
}

interface TargetRow {
  id: string
  cashflow: CashflowType
  from_account_id: string | null
  category_name: string | null
  to_name: string | null
}

const VIA_LABEL: Record<Via, string> = { telegram: 'Telegram', agentos: 'Agent OS', app: 'aplikasi' }

/** The row an answer lands on: the email row, or the statement row it was folded into. */
async function target(db: Scope, householdId: string, transactionId: string): Promise<TargetRow | null> {
  return db.maybeOne<TargetRow>(sql`
    SELECT t.id, t.cashflow, t.from_account_id, c.name AS category_name, a.name AS to_name
    FROM public.transactions e
    JOIN public.transactions t
      ON t.id = CASE WHEN e.deleted_at IS NOT NULL THEN e.duplicate_of ELSE e.id END
    LEFT JOIN public.categories c ON c.id = t.category_id
    LEFT JOIN public.accounts a ON a.id = t.to_account_id
    WHERE e.id = ${transactionId} AND e.household_id = ${householdId} AND t.deleted_at IS NULL`)
}

function settledLabel(row: TargetRow, via: string | null): string {
  const what = row.cashflow === 'transfer' && row.to_name ? `ke ${row.to_name}` : row.category_name ?? 'tanpa kategori'
  return via ? `${what} (lewat ${VIA_LABEL[via as Via] ?? via})` : what
}

export async function answerPrompt(
  db: Scope,
  householdId: string,
  promptId: string,
  choice: Choice,
  via: Via,
): Promise<AnswerResult> {
  return db.tx(async (t) => {
    const prompt = await t.maybeOne<PromptRow>(sql`
      SELECT id, kind, status, answered_via, transaction_id, messages
      FROM public.category_prompts
      WHERE id = ${promptId} AND household_id = ${householdId}
      FOR UPDATE`)
    if (!prompt) return { status: 'missing' }

    const row = await target(t, householdId, prompt.transaction_id)
    if (prompt.status !== 'open') {
      return row ? { status: 'already', label: settledLabel(row, prompt.answered_via) } : { status: 'missing' }
    }
    if (!row) {
      await t.rows(sql`UPDATE public.category_prompts SET status = 'skipped', awaiting_chat = NULL WHERE id = ${promptId}`)
      return { status: 'missing' }
    }

    const close = async (status: 'answered' | 'skipped') => {
      await t.rows(sql`
        UPDATE public.category_prompts
        SET status = ${status}, answered_via = ${status === 'answered' ? via : null},
            answered_at = now(), awaiting_chat = NULL
        WHERE id = ${promptId}`)
    }

    if (choice.type === 'skip') {
      await close('skipped')
      return { status: 'skipped', messages: prompt.messages }
    }

    if (choice.type === 'spending') {
      if (prompt.kind !== 'account') return { status: 'refused', message: 'Ini sudah pertanyaan kategori.' }
      await t.rows(sql`UPDATE public.category_prompts SET kind = 'category', awaiting_chat = NULL WHERE id = ${promptId}`)
      return { status: 'reshaped', messages: prompt.messages }
    }

    if (choice.type === 'account') {
      if (prompt.kind !== 'account' || row.cashflow !== 'spending' || !row.from_account_id) {
        return { status: 'refused', message: 'Transaksi ini bukan pindah akun.' }
      }
      if (choice.accountId === row.from_account_id) {
        return { status: 'refused', message: 'Akun tujuan sama dengan akun asal.' }
      }
      const account = await t.maybeOne<{ id: string; name: string }>(sql`
        SELECT id, name FROM public.accounts
        WHERE id = ${choice.accountId} AND household_id = ${householdId} AND archived_at IS NULL`)
      if (!account) return { status: 'refused', message: 'Akun itu tidak ada.' }
      await t.rows(sql`
        UPDATE public.transactions SET
          cashflow = 'transfer', to_account_id = ${account.id},
          category_id = (
            SELECT id FROM public.categories
            WHERE household_id = ${householdId} AND cashflow = 'transfer' AND archived_at IS NULL
            ORDER BY sort_order, name LIMIT 1),
          needs_review = false, confirmed_at = now(), updated_at = now()
        WHERE id = ${row.id}`)
      await close('answered')
      return { status: 'applied', label: `ke ${account.name}`, messages: prompt.messages, transactionId: row.id }
    }

    const category = await t.maybeOne<{ id: string; name: string; cashflow: CashflowType }>(sql`
      SELECT c.id, c.name, c.cashflow FROM public.categories c
      WHERE c.id = ${choice.categoryId} AND c.household_id = ${householdId} AND c.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.categories k WHERE k.parent_id = c.id AND k.archived_at IS NULL)`)
    if (!category) return { status: 'refused', message: 'Kategori itu tidak ada, atau punya subkategori. Pilih subkategorinya.' }
    if (directionOf(category.cashflow) !== directionOf(row.cashflow)) {
      return { status: 'refused', message: directionRefusal(category.name, category.cashflow, row.cashflow) }
    }
    await t.rows(sql`
      UPDATE public.transactions SET
        category_id = ${category.id}, cashflow = ${category.cashflow},
        needs_review = false, confirmed_at = now(), updated_at = now()
      WHERE id = ${row.id}`)
    await close('answered')
    return { status: 'applied', label: category.name, messages: prompt.messages, transactionId: row.id }
  })
}

/** Records where a question was shown, so a later answer can close every copy. */
export async function rememberMessage(db: Scope, promptId: string, message: PromptMessage): Promise<void> {
  await db.rows(sql`
    UPDATE public.category_prompts
    SET messages = messages || ${JSON.stringify([message])}::jsonb
    WHERE id = ${promptId}`)
}

/** "Type it": the next text from this chat answers this prompt. One waiting prompt per chat. */
export async function awaitText(db: Scope, householdId: string, promptId: string, chat: string): Promise<boolean> {
  return db.tx(async (t) => {
    await t.rows(sql`
      UPDATE public.category_prompts SET awaiting_chat = NULL
      WHERE household_id = ${householdId} AND awaiting_chat = ${chat}`)
    const set = await t.rows(sql`
      UPDATE public.category_prompts SET awaiting_chat = ${chat}
      WHERE id = ${promptId} AND household_id = ${householdId} AND status = 'open' AND kind = 'category'
      RETURNING id`)
    return set.length > 0
  })
}

export async function waitingPrompt(db: Scope, householdId: string, chat: string): Promise<string | null> {
  const row = await db.maybeOne<{ id: string }>(sql`
    SELECT id FROM public.category_prompts
    WHERE household_id = ${householdId} AND awaiting_chat = ${chat} AND status = 'open'
    ORDER BY created_at DESC LIMIT 1`)
  return row?.id ?? null
}

export interface CategoryOption {
  id: string
  name: string
}

/**
 * Categories matching what somebody typed: exact name first, then names that
 * start with it, then names containing it. Only categories a row in this
 * direction can take.
 */
export async function findTypedCategory(
  db: Scope,
  householdId: string,
  promptId: string,
  typed: string,
): Promise<CategoryOption[]> {
  const wanted = normalise(typed)
  if (wanted.length < 2) return []
  const options = await categoryOptions(db, householdId, promptId)
  const named = options.map((option) => ({ ...option, key: normalise(option.name) }))
  const exact = named.filter((option) => option.key === wanted)
  if (exact.length > 0) return exact
  const prefix = named.filter((option) => option.key.startsWith(wanted))
  if (prefix.length > 0) return prefix
  return named.filter((option) => option.key.includes(wanted))
}

/**
 * Every leaf category this prompt's row can take, most used first. The order
 * is the household's own habit over the last 90 days, so the buttons a person
 * taps most sit at the top of every page.
 */
export async function categoryOptions(db: Scope, householdId: string, promptId: string): Promise<CategoryOption[]> {
  const rows = await db.rows<{ id: string; name: string; cashflow: CashflowType; used: number }>(sql`
    SELECT c.id, c.name, c.cashflow,
      (SELECT count(*)::int FROM public.transactions u
       WHERE u.category_id = c.id AND u.deleted_at IS NULL
         AND u.occurred_at > now() - interval '90 days') AS used
    FROM public.categories c
    WHERE c.household_id = ${householdId} AND c.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.categories k WHERE k.parent_id = c.id AND k.archived_at IS NULL)
    ORDER BY used DESC, c.sort_order, c.name`)
  const prompt = await db.maybeOne<{ cashflow: CashflowType }>(sql`
    SELECT t.cashflow FROM public.category_prompts p
    JOIN public.transactions e ON e.id = p.transaction_id
    JOIN public.transactions t ON t.id = CASE WHEN e.deleted_at IS NOT NULL THEN e.duplicate_of ELSE e.id END
    WHERE p.id = ${promptId} AND p.household_id = ${householdId}`)
  if (!prompt) return []
  const direction = directionOf(prompt.cashflow)
  return rows.filter((row) => directionOf(row.cashflow) === direction).map(({ id, name }) => ({ id, name }))
}

/*
  Words that say where or how a payment happened rather than who was paid.
  Banks spell the same shop differently ("Resto Crisbar Mrcbuana" from Mandiri,
  "AYAM CRISBAR MERCUBUANA" from BCA), so history is also matched on the words
  that are left, and these would match half the ledger.
*/
const PLACE_WORDS = new Set([
  'jakarta', 'barat', 'timur', 'selatan', 'utara', 'pusat', 'bandung', 'depok', 'tangerang', 'bekasi', 'bogor',
  'indonesia', 'resto', 'restoran', 'restaurant', 'warung', 'store', 'payment', 'pembayaran', 'transfer',
  'merchant', 'debit', 'kredit', 'cabang', 'plaza', 'official', 'online', 'indomaret', 'alfamart',
])

/** The distinctive words of a merchant description: five letters or more, no place or channel words. */
export function merchantWords(description: string): string[] {
  const words = description.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 5 && !PLACE_WORDS.has(w))
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 3)
}

/**
 * Up to `limit` likely categories for a prompt, best first: the importer's own
 * guess (a rule or Agent OS's hint), then what the same merchant was filed
 * under before (same description, then sharing a distinctive word), then the
 * household's most used categories in the same direction.
 */
export async function suggestedCategories(
  db: Scope,
  householdId: string,
  promptId: string,
  limit = 6,
): Promise<CategoryOption[]> {
  const options = await categoryOptions(db, householdId, promptId)
  const allowed = new Map(options.map((option) => [option.id, option]))
  const picked: CategoryOption[] = []
  const add = (id: string | null | undefined) => {
    const option = id ? allowed.get(id) : undefined
    if (option && !picked.some((p) => p.id === option.id) && picked.length < limit) picked.push(option)
  }

  const row = await db.maybeOne<{ category_id: string | null; description: string }>(sql`
    SELECT t.category_id, t.description FROM public.category_prompts p
    JOIN public.transactions t ON t.id = p.transaction_id
    WHERE p.id = ${promptId} AND p.household_id = ${householdId}`)
  if (!row) return []
  add(row.category_id)

  const history = await db.rows<{ category_id: string }>(sql`
    SELECT category_id FROM public.transactions
    WHERE household_id = ${householdId} AND deleted_at IS NULL AND confirmed_at IS NOT NULL
      AND category_id IS NOT NULL AND lower(description) = ${row.description.toLowerCase()}
      AND occurred_at > now() - interval '365 days'
    GROUP BY category_id ORDER BY count(*) DESC LIMIT 3`)
  history.forEach((h) => add(h.category_id))

  const words = merchantWords(row.description)
  if (words.length > 0) {
    // Letters only, so a word can never carry a LIKE wildcard of its own.
    const similar = await db.rows<{ category_id: string }>(sql`
      SELECT category_id FROM public.transactions
      WHERE household_id = ${householdId} AND deleted_at IS NULL AND confirmed_at IS NOT NULL
        AND category_id IS NOT NULL AND occurred_at > now() - interval '365 days'
        AND (${sql.join(words.map((w) => sql`lower(description) LIKE ${`%${w}%`}`), sql` OR `)})
      GROUP BY category_id ORDER BY count(*) DESC LIMIT 3`)
    similar.forEach((h) => add(h.category_id))
  }

  for (const option of options) add(option.id)
  return picked
}

/**
 * "Always file this merchant here": a rule from the answered row, the same
 * pattern the review screen proposes. Re-pointing an identical rule instead of
 * adding a second one keeps the rules list free of duplicates.
 */
export async function ruleFromPrompt(db: Scope, householdId: string, promptId: string): Promise<string | null> {
  const row = await db.maybeOne<{ id: string; description: string; category_id: string | null; category_name: string | null }>(sql`
    SELECT t.id, t.description, t.category_id, c.name AS category_name
    FROM public.category_prompts p
    JOIN public.transactions e ON e.id = p.transaction_id
    JOIN public.transactions t ON t.id = CASE WHEN e.deleted_at IS NOT NULL THEN e.duplicate_of ELSE e.id END
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE p.id = ${promptId} AND p.household_id = ${householdId} AND p.status = 'answered'`)
  if (!row?.category_id) return null
  const suggestion = suggestPattern({ id: row.id, description: row.description })
  if (!suggestion) return null

  const existing = await db.maybeOne<{ id: string }>(sql`
    SELECT id FROM public.categorization_rules
    WHERE household_id = ${householdId} AND match_type = ${suggestion.matchType} AND pattern = ${suggestion.pattern}`)
  if (existing) {
    await db.rows(sql`
      UPDATE public.categorization_rules SET category_id = ${row.category_id}, cashflow = NULL, auto_apply = true
      WHERE id = ${existing.id}`)
  } else {
    await db.rows(sql`
      INSERT INTO public.categorization_rules (household_id, priority, match_type, pattern, category_id, auto_apply)
      VALUES (${householdId}, 100, ${suggestion.matchType}, ${suggestion.pattern}, ${row.category_id}, true)`)
  }
  return `"${suggestion.pattern}" langsung masuk ${row.category_name}`
}
