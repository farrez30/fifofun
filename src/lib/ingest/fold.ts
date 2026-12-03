import { setClause, sql, type Scope } from '@/db/query'
import { planMerge } from '@/lib/ledger/conflicts'
import type { CashflowType } from '@/lib/ledger/types'
import { pairUnique, TWIN_WINDOW_MS, type Timed } from './match'

/**
 * Folding emailed rows into the statement rows that report the same movement,
 * at the moment the statement is imported (ADR 0012).
 *
 * The email row came first and may already carry what a person said about it
 * in Telegram. The statement row is the one that proves the balance, so it is
 * kept and the email row is hidden behind it (`duplicate_of`), exactly as a
 * merged manual entry is. Only an unambiguous pair is folded; the rest are
 * left to the duplicate review that manual entries already go through.
 *
 * What crosses over follows `planMerge`, with one difference: a category the
 * person chose in chat is a decision about this one payment, so it wins over
 * an import rule's habit instead of making the import stop and ask.
 */

interface Written {
  id: string
  occurred_at: string
  amount: number | string
  from_account_id: string | null
  to_account_id: string | null
}

interface EmailRow extends Timed {
  account: string
  cashflow: CashflowType
  categoryId: string | null
  categoryCashflow: CashflowType | null
  note: string | null
  confirmedAt: Date | null
}

export async function foldEmailTwins(db: Scope, householdId: string, written: Written[], now = new Date()): Promise<number> {
  if (written.length === 0) return 0
  const times = written.map((row) => new Date(row.occurred_at).getTime())
  const from = new Date(Math.min(...times) - TWIN_WINDOW_MS).toISOString()
  const to = new Date(Math.max(...times) + TWIN_WINDOW_MS).toISOString()

  const emails = await db.rows<Record<string, unknown>>(sql`
    SELECT t.id, t.occurred_at, t.amount::text AS amount, coalesce(t.from_account_id, t.to_account_id) AS account,
           t.cashflow, t.category_id, c.cashflow AS category_cashflow, t.note, t.confirmed_at
    FROM public.transactions t
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE t.household_id = ${householdId} AND t.source = 'email' AND t.deleted_at IS NULL
      AND t.occurred_at BETWEEN ${from} AND ${to}`)
  if (emails.length === 0) return 0

  const emailRows: EmailRow[] = emails.map((row) => ({
    id: row.id as string,
    occurredAt: new Date(row.occurred_at as string),
    amount: BigInt(row.amount as string),
    account: row.account as string,
    cashflow: row.cashflow as CashflowType,
    categoryId: (row.category_id as string | null) ?? null,
    categoryCashflow: (row.category_cashflow as CashflowType | null) ?? null,
    note: (row.note as string | null) ?? null,
    confirmedAt: row.confirmed_at ? new Date(row.confirmed_at as string) : null,
  }))
  const statementRows = written.map((row) => ({
    id: row.id,
    occurredAt: new Date(row.occurred_at),
    amount: BigInt(row.amount),
    account: (row.from_account_id ?? row.to_account_id) as string,
  }))

  // One account at a time: an equal amount on another account is another movement.
  let folded = 0
  for (const account of new Set(emailRows.map((row) => row.account))) {
    const { pairs } = pairUnique(
      emailRows.filter((row) => row.account === account),
      statementRows.filter((row) => row.account === account),
    )
    for (const { left: email, right: statement } of pairs) {
      const target = await db.maybeOne<{ cashflow: CashflowType; category_id: string | null; note: string | null; confirmed_at: string | null }>(sql`
        SELECT cashflow, category_id, note, confirmed_at FROM public.transactions
        WHERE id = ${statement.id} AND household_id = ${householdId}`)
      if (!target) continue

      // Only a person's answer is worth carrying; an unanswered email row's
      // category is a guess no better than the statement's own.
      const answered = email.confirmedAt !== null
      const decision = planMerge(
        { cashflow: email.cashflow, categoryId: answered ? email.categoryId : null, note: email.note, confirmedAt: email.confirmedAt },
        answered ? email.categoryCashflow : null,
        {
          cashflow: target.cashflow,
          categoryId: target.category_id,
          note: target.note,
          confirmedAt: target.confirmed_at ? new Date(target.confirmed_at) : null,
        },
        now,
        answered ? 'manual' : undefined,
      )

      await db.tx(async (t) => {
        if (decision.importedPatch) {
          await t.rows(sql`
            UPDATE public.transactions SET ${setClause({ ...decision.importedPatch, updated_at: now.toISOString() })}
            WHERE id = ${statement.id} AND household_id = ${householdId}`)
        }
        await t.rows(sql`
          UPDATE public.transactions SET deleted_at = ${now.toISOString()}, duplicate_of = ${statement.id}
          WHERE id = ${email.id} AND household_id = ${householdId}`)
        await t.rows(sql`
          UPDATE public.transaction_details SET transaction_id = ${statement.id}
          WHERE transaction_id = ${email.id}`)
      })
      folded++
    }
  }
  return folded
}
