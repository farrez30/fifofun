'use server'

import { updateTag } from 'next/cache'
import { txTag } from '@/lib/queries/tags'
import { z } from 'zod'
import {
  SESSION_EXPIRED,
  WRITE_FAILED,
  context,
  fail,
  hhmmField,
  invalidFields,
  isoDateField,
  optionalUuid,
  positiveSen,
  senField,
  writeFailed,
  type ActionResult,
} from '@/lib/actions'
import { toJakartaInstant } from '@/lib/datetime'
import { needsCategoryChoice, planMerge } from '@/lib/ledger/conflicts'
import { findStaleAdjustments } from '@/lib/ledger/adjustments'
import {
  adjustmentFor,
  adjustmentNote,
  describeProblem,
  manualDedupeKey,
  sidesFor,
  withinDateBounds,
  type Adjustment,
} from '@/lib/ledger/manual'
import { computeAccountMovements } from '@/lib/ledger/monthly'
import { validateEntry, type CashflowType } from '@/lib/ledger/types'
import { formatIdr } from '@/lib/money'
import { groupRefusal } from '@/lib/queries/categories'
import { getAccounts, getAdjustments, getAllTransactions } from '@/lib/queries/household'
import { insertInto, setClause, sql, type Scope } from '@/db/query'

/**
 * The first write path in this app that creates a ledger row from a form.
 *
 * Three rules shape all of it. The cashflow is never read from the request: it
 * comes from the category row, the way the review queue already does it, so a
 * crafted form cannot move spending into income. The account sides are derived
 * from that cashflow rather than submitted, so the check constraint that
 * guards every balance cannot be reached with a stray side. And every write
 * carries a client-generated key, so a double tap on a phone with a slow
 * connection writes one row and says so.
 *
 * Deleting is `deleted_at` and never a delete. A row from the bank cannot be
 * deleted at all: the running balance the import reconciles against is built
 * from those rows, and a hole in it would make the one external check this app
 * has stop meaning anything.
 */

const MAX_DESCRIPTION = 140
const MAX_NOTE = 500

const entrySchema = z.object({
  clientId: z.uuid(),
  // The placeholder option is disabled, so an unpicked category arrives as null.
  categoryId: z.uuid('Kategorinya belum dipilih.'),
  accountId: optionalUuid,
  fromAccountId: optionalUuid,
  toAccountId: optionalUuid,
  amount: positiveSen,
  date: isoDateField,
  time: hhmmField,
  description: z.string().trim().min(1, 'Keterangannya belum diisi.').max(MAX_DESCRIPTION),
  note: z
    .string()
    .trim()
    .max(MAX_NOTE)
    .transform((value) => value || null),
})

const deleteSchema = z.object({ transactionId: z.uuid() })

const adjustSchema = z.object({
  clientId: z.uuid(),
  accountId: z.uuid(),
  /** Zero is a real answer: an empty wallet is a balance like any other. */
  actual: senField,
  /** What the page showed, so a balance that moved since is caught. */
  expectedComputed: z
    .string()
    .trim()
    .regex(/^-?\d{1,21}$/, 'Saldo tercatatnya tidak terbaca.')
    .transform((digits) => BigInt(digits)),
  date: isoDateField,
})

const pairSchema = z.object({ manualId: z.uuid(), importedId: z.uuid() })
const mergeSchema = pairSchema.extend({ keep: z.enum(['manual', 'imported']).optional() })

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Isiannya belum lengkap.'
}

/** A unique violation: the client key was already written, so the tap was a repeat. */
function isDuplicate(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505'
}

/**
 * A hand-typed row moves every page that shows money, and they all read the
 * ledger through the one tag. Expiring it also clears the client's router
 * cache, so the figures on screen are the written ones (read your own write).
 */
function revalidateLedger(householdId: string) {
  updateTag(txTag(householdId))
}

export async function recordEntry(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = entrySchema.safeParse({
    clientId: formData.get('clientId'),
    categoryId: formData.get('categoryId'),
    accountId: formData.get('accountId') ?? '',
    fromAccountId: formData.get('fromAccountId') ?? '',
    toAccountId: formData.get('toAccountId') ?? '',
    amount: formData.get('amount') ?? '',
    date: formData.get('date') ?? '',
    time: formData.get('time') ?? '',
    description: formData.get('description') ?? '',
    note: formData.get('note') ?? '',
  })
  if (!parsed.success) {
    return { ...fail('Isiannya belum lengkap.', firstIssue(parsed.error)), fieldErrors: invalidFields(parsed.error) }
  }

  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)
  const { db, householdId } = ctx
  const input = parsed.data

  const category = await db
    .maybeOne<{ id: string; name: string; cashflow: CashflowType }>(sql`
      SELECT id, name, cashflow FROM public.categories
      WHERE household_id = ${householdId} AND id = ${input.categoryId} AND archived_at IS NULL`)
    .catch(() => null)
  if (!category) return fail('Kategori itu tidak ada di rumah tangga ini.')

  const isGroup = await groupRefusal(householdId, input.categoryId, category.name)
  if (isGroup) return fail('Kelompok tidak bisa dipakai langsung.', isGroup)

  const cashflow = category.cashflow
  const sides = sidesFor(cashflow, input)

  if (cashflow === 'transfer' && (!sides.fromAccountId || !sides.toAccountId)) {
    return fail('Pilih akunnya.', 'Perpindahan butuh akun asal dan akun tujuan.')
  }
  if (cashflow !== 'transfer' && !sides.fromAccountId && !sides.toAccountId) {
    return fail('Pilih akunnya.', 'Setiap catatan menempel pada satu akun.')
  }
  if (cashflow === 'transfer' && sides.fromAccountId === sides.toAccountId) {
    return fail(
      'Akun asal dan tujuan tidak boleh sama.',
      'Perpindahan ke akun yang sama tidak menggerakkan apa pun.',
    )
  }

  // A set, so a row naming one account on both sides is answered by the
  // sentence above rather than by a lookup that appears to find nothing.
  const ids = [
    ...new Set([sides.fromAccountId, sides.toAccountId].filter((id): id is string => Boolean(id))),
  ]
  const owned = await db
    .rows(sql`
      SELECT id FROM public.accounts
      WHERE household_id = ${householdId} AND id = ANY(${sql.param(ids)}::uuid[]) AND archived_at IS NULL`)
    .catch(() => [])
  if (owned.length !== ids.length) {
    return fail('Akun itu tidak ada di rumah tangga ini.')
  }

  const [year, month, day] = input.date.split('-').map(Number)
  const [hour, minute] = input.time.split(':').map(Number)
  const occurredAt = toJakartaInstant({ year, month, day }, { hour, minute, second: 0 })
  if (!withinDateBounds(occurredAt, new Date())) {
    return fail('Tanggalnya di luar jangkauan.', 'Paling lambat besok, paling awal tahun 2000.')
  }

  const problems = validateEntry({
    id: input.clientId,
    occurredAt,
    description: input.description,
    amount: input.amount,
    cashflow,
    categoryId: input.categoryId,
    ...sides,
    source: 'manual',
  })
  if (problems.length > 0) return fail(describeProblem(problems[0]))

  const now = new Date().toISOString()
  const write = insertInto('transactions', {
    household_id: householdId,
    occurred_at: occurredAt.toISOString(),
    description: input.description,
    amount: input.amount.toString(),
    cashflow,
    category_id: input.categoryId,
    from_account_id: sides.fromAccountId,
    to_account_id: sides.toAccountId,
    source: 'manual',
    dedupe_key: manualDedupeKey(input.clientId),
    note: input.note,
    // Typed by a person who chose the category, so there is nothing for the
    // review queue to ask about.
    confirmed_at: now,
    needs_review: false,
  })

  try {
    await db.rows(write)
  } catch (error) {
    if (isDuplicate(error)) {
      return {
        ok: true,
        message: 'Sudah tersimpan sebelumnya.',
        detail: 'Tombol yang ditekan dua kali tidak mencatat dua kali.',
      }
    }
    return writeFailed('catat', 'Catatannya gagal disimpan.', error)
  }

  revalidateLedger(householdId)
  return {
    ok: true,
    message: `${formatIdr(input.amount, { decimals: input.amount % 100n !== 0n })} tercatat ke ${category.name}.`,
    applied: 1,
  }
}

export async function deleteEntry(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = deleteSchema.safeParse({ transactionId: formData.get('transactionId') })
  if (!parsed.success) return fail('Catatannya tidak dikenali.')

  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)

  let data: unknown[]
  try {
    // A bank row is a fact the running balance is reconciled against; hiding
    // one would make the only external check this app has stop adding up.
    data = await ctx.db.rows(sql`
      UPDATE public.transactions SET deleted_at = ${new Date().toISOString()}
      WHERE id = ${parsed.data.transactionId}
        AND household_id = ${ctx.householdId}
        AND source IN ('manual', 'telegram')
        AND deleted_at IS NULL
      RETURNING id`)
  } catch (error) {
    return writeFailed('catat', 'Gagal menghapus catatannya.', error)
  }
  if (data.length === 0) {
    return fail(
      'Catatan itu tidak ditemukan, atau berasal dari bank.',
      'Baris dari e-Statement tidak bisa dihapus karena rekonsiliasi saldo bergantung padanya.',
    )
  }

  revalidateLedger(ctx.householdId)
  return {
    ok: true,
    message: 'Catatannya dihapus.',
    detail: 'Barisnya disembunyikan dari semua hitungan; datanya tetap ada.',
  }
}

/** The category a correction is filed under, made on first use. Null if it could not be. */
async function adjustmentCategory(
  db: Scope,
  householdId: string,
  adjustment: Pick<Adjustment, 'cashflow' | 'categoryName'>,
): Promise<string | null> {
  const existing = await db
    .maybeOne<{ id: string }>(sql`
      SELECT id FROM public.categories
      WHERE household_id = ${householdId}
        AND cashflow = ${adjustment.cashflow}
        AND name = ${adjustment.categoryName}
        AND archived_at IS NULL`)
    .catch(() => null)
  if (existing) return existing.id

  try {
    const created = await db.maybeOne<{ id: string }>(
      insertInto('categories', { household_id: householdId, name: adjustment.categoryName, cashflow: adjustment.cashflow }),
    )
    return created?.id ?? null
  } catch (error) {
    console.error('[catat] kategori penyesuaian gagal dibuat', error)
    return null
  }
}

export async function adjustBalance(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = adjustSchema.safeParse({
    clientId: formData.get('clientId'),
    accountId: formData.get('accountId'),
    actual: formData.get('actual') ?? '',
    expectedComputed: formData.get('expectedComputed') ?? '',
    date: formData.get('date') ?? '',
  })
  if (!parsed.success) return fail('Isiannya belum lengkap.', firstIssue(parsed.error))

  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)
  const { db, householdId } = ctx
  const input = parsed.data

  const accounts = await getAccounts(householdId)
  const account = accounts.find((candidate) => candidate.id === input.accountId)
  if (!account) return fail('Akun itu tidak ada di rumah tangga ini.')

  // Recomputed here rather than trusted from the form: the figure decides how
  // large the correction is, and a page open in another tab may be stale.
  const movements = computeAccountMovements(await getAllTransactions(householdId), accounts)
  const closing = movements.find((movement) => movement.accountId === account.id)?.closing ?? 0n
  if (closing !== input.expectedComputed) {
    return fail(
      'Saldo akun ini berubah sejak halaman dibuka.',
      `Sekarang tercatat ${formatIdr(closing)}. Muat ulang halaman, lalu ulangi.`,
    )
  }

  const adjustment = adjustmentFor(closing, input.actual)
  if (!adjustment) {
    return { ok: true, message: 'Saldonya sudah sama. Tidak ada yang ditulis.' }
  }

  const categoryId = await adjustmentCategory(db, householdId, adjustment)
  if (!categoryId) return fail('Kategori penyesuaian belum ada dan gagal dibuat.', WRITE_FAILED)

  const [year, month, day] = input.date.split('-').map(Number)
  // Late in the day, so the correction lands after whatever it is correcting.
  const occurredAt = toJakartaInstant({ year, month, day }, { hour: 23, minute: 59, second: 0 })
  if (!withinDateBounds(occurredAt, new Date())) {
    return fail('Tanggalnya di luar jangkauan.', 'Paling lambat besok, paling awal tahun 2000.')
  }

  const size = adjustment.delta < 0n ? -adjustment.delta : adjustment.delta
  const sides = sidesFor(adjustment.cashflow, { accountId: account.id })
  const now = new Date().toISOString()

  const write = insertInto('transactions', {
    household_id: householdId,
    occurred_at: occurredAt.toISOString(),
    description: `Penyesuaian saldo ${account.name}`,
    amount: size.toString(),
    cashflow: adjustment.cashflow,
    category_id: categoryId,
    from_account_id: sides.fromAccountId,
    to_account_id: sides.toAccountId,
    source: 'manual',
    dedupe_key: manualDedupeKey(input.clientId),
    note: adjustmentNote(account.name, closing, input.actual),
    confirmed_at: now,
    needs_review: false,
  })

  try {
    await db.rows(write)
  } catch (error) {
    if (isDuplicate(error)) {
      return { ok: true, message: 'Penyesuaiannya sudah tercatat sebelumnya.' }
    }
    return writeFailed('catat', 'Penyesuaiannya gagal disimpan.', error)
  }

  revalidateLedger(householdId)
  return {
    ok: true,
    message: `Saldo ${account.name} ${adjustment.delta < 0n ? 'dikurangi' : 'ditambah'} ${formatIdr(size)}.`,
    detail: 'Tercatat sebagai transaksi penyesuaian, bukan perubahan saldo awal.',
    applied: 1,
  }
}

/**
 * Brings every stale balance correction back onto the balance the household
 * said was real (src/lib/ledger/adjustments.ts says why they go stale).
 *
 * Everything is recomputed here from the database; the page only asks. A
 * correction the balance no longer needs is hidden rather than kept at zero,
 * since the ledger refuses a zero amount and an empty row explains nothing.
 */
export async function recomputeAdjustments(): Promise<ActionResult> {
  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)
  const { db, householdId } = ctx

  const [accounts, transactions, adjustments] = await Promise.all([
    getAccounts(householdId, { includeArchived: true }),
    getAllTransactions(householdId),
    getAdjustments(householdId),
  ])
  const openings = new Map(accounts.map((account) => [account.id, account.openingBalance]))
  const stale = findStaleAdjustments(transactions, adjustments, openings)
  if (stale.length === 0) return { ok: true, message: 'Semua penyesuaian saldo sudah pas.' }

  const names = new Map(accounts.map((account) => [account.id, account.name]))
  const now = new Date().toISOString()
  for (const row of stale) {
    const name = names.get(row.accountId) ?? 'akun'
    let write: Record<string, string | null> = { deleted_at: now }
    if (row.amount > 0n) {
      const kind = adjustmentFor(0n, row.cashflow === 'income' ? 1n : -1n)
      const categoryId = kind ? await adjustmentCategory(db, householdId, kind) : null
      if (!categoryId) return fail('Kategori penyesuaian belum ada dan gagal dibuat.', WRITE_FAILED)
      const signed = row.cashflow === 'income' ? row.amount : -row.amount
      const sides = sidesFor(row.cashflow, { accountId: row.accountId })
      write = {
        amount: row.amount.toString(),
        cashflow: row.cashflow,
        category_id: categoryId,
        from_account_id: sides.fromAccountId,
        to_account_id: sides.toAccountId,
        note: adjustmentNote(name, row.actual - signed, row.actual),
      }
    }

    try {
      await db.rows(sql`
        UPDATE public.transactions SET ${setClause(write)}
        WHERE id = ${row.id} AND household_id = ${householdId} AND source = 'manual'
        RETURNING id`)
    } catch (error) {
      return writeFailed('catat', `Penyesuaian saldo ${name} gagal dihitung ulang.`, error)
    }
  }

  revalidateLedger(householdId)
  const touched = [...new Set(stale.map((row) => names.get(row.accountId) ?? 'akun'))]
  return {
    ok: true,
    message: `${stale.length} penyesuaian saldo dihitung ulang.`,
    detail: `Saldo ${touched.join(', ')} kembali ke angka yang kamu catat waktu itu.`,
    applied: stale.length,
  }
}

const MERGE_DETAIL = {
  'category-and-note': 'Kategori dan catatan dari entri manual dipindahkan ke baris bank.',
  note: 'Hanya catatannya yang dipindahkan: baris bank sudah dipastikan kategorinya.',
  nothing: 'Tidak ada yang perlu dipindahkan dari catatan manualnya.',
} as const

export async function mergeDuplicate(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = mergeSchema.safeParse({
    manualId: formData.get('manualId'),
    importedId: formData.get('importedId'),
    keep: formData.get('keep') ?? undefined,
  })
  if (!parsed.success) return fail('Pasangannya tidak dikenali.')

  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)
  const { db, householdId } = ctx
  const { manualId, importedId, keep } = parsed.data

  const rows = await db
    .rows<Record<string, unknown>>(sql`
      SELECT id, source, cashflow, category_id, note, confirmed_at, duplicate_of, deleted_at
      FROM public.transactions
      WHERE household_id = ${householdId} AND id = ANY(${sql.param([manualId, importedId])}::uuid[])`)
    .catch(() => [])

  const manual = rows.find((row) => row.id === manualId)
  const imported = rows.find((row) => row.id === importedId)

  // Pressing the button twice, or having done it in another tab, is a state
  // that already holds rather than an error.
  if (manual?.deleted_at && manual.duplicate_of === importedId) {
    return { ok: true, message: 'Sudah digabungkan sebelumnya.' }
  }
  // An emailed row (ADR 0012) pairs with its statement row exactly as a typed one does.
  const loose = (source: unknown) => source === 'manual' || source === 'email'
  if (!manual || !imported || !loose(manual.source) || loose(imported.source)) {
    return fail('Pasangan itu tidak ditemukan lagi.', 'Mungkin sudah diselesaikan di tab lain.')
  }
  if (manual.duplicate_of !== importedId || manual.deleted_at || imported.deleted_at) {
    return fail('Pasangan itu tidak ditemukan lagi.', 'Mungkin sudah diselesaikan di tab lain.')
  }

  let categoryCashflow: CashflowType | null = null
  if (manual.category_id) {
    const category = await db
      .maybeOne<{ cashflow: CashflowType }>(sql`
        SELECT cashflow FROM public.categories
        WHERE household_id = ${householdId} AND id = ${manual.category_id as string}`)
      .catch(() => null)
    categoryCashflow = category?.cashflow ?? null
  }

  const manualSide = {
    cashflow: manual.cashflow as CashflowType,
    categoryId: (manual.category_id as string | null) ?? null,
    note: (manual.note as string | null) ?? null,
    confirmedAt: manual.confirmed_at ? new Date(manual.confirmed_at as string) : null,
  }
  const importedSide = {
    cashflow: imported.cashflow as CashflowType,
    categoryId: (imported.category_id as string | null) ?? null,
    note: (imported.note as string | null) ?? null,
    confirmedAt: imported.confirmed_at ? new Date(imported.confirmed_at as string) : null,
  }
  // Checked here too, not only by the form: a merge that silently picked a
  // side is the thing the choice exists to prevent.
  if (!keep && needsCategoryChoice(manualSide, categoryCashflow, importedSide)) {
    return fail(
      'Pilih kategori yang dipakai.',
      'Kategori catatanmu dan kategori baris bank berbeda. Pilih salah satu, lalu gabungkan lagi.',
    )
  }

  const now = new Date()
  const decision = planMerge(manualSide, categoryCashflow, importedSide, now, keep)

  if (decision.importedPatch) {
    try {
      await db.rows(sql`
        UPDATE public.transactions SET ${setClause({ ...decision.importedPatch })}
        WHERE id = ${importedId} AND household_id = ${householdId}
        RETURNING id`)
    } catch (error) {
      return writeFailed('catat', 'Gagal memindahkan kategorinya ke baris bank.', error)
    }
  }

  try {
    await db.rows(sql`
      UPDATE public.transactions SET deleted_at = ${now.toISOString()}
      WHERE id = ${manualId} AND household_id = ${householdId}
      RETURNING id`)
  } catch (hideError) {
    return writeFailed('catat', 'Kategorinya pindah, tapi catatan manualnya gagal dihapus.', hideError)
  }

  revalidateLedger(householdId)
  return {
    ok: true,
    message: 'Digabungkan. Baris dari bank yang dipakai, catatan manualnya dihapus.',
    detail: MERGE_DETAIL[decision.adopted],
    applied: 1,
  }
}

export async function keepBoth(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = pairSchema.safeParse({
    manualId: formData.get('manualId'),
    importedId: formData.get('importedId'),
  })
  if (!parsed.success) return fail('Pasangannya tidak dikenali.')

  const ctx = await context()
  if (!ctx) return fail(SESSION_EXPIRED)
  const { db, householdId } = ctx

  let data: unknown[]
  try {
    data = await db.rows(sql`
      UPDATE public.transactions SET duplicate_of = NULL
      WHERE id = ${parsed.data.manualId}
        AND household_id = ${householdId}
        AND source IN ('manual', 'email')
        AND duplicate_of = ${parsed.data.importedId}
      RETURNING id`)
  } catch (error) {
    return writeFailed('catat', 'Gagal menyimpan keputusannya.', error)
  }

  if (data.length === 0) {
    // Either it was already decided, or the pair never existed. Reading the row
    // tells the two apart, and only one of them is a failure.
    const manual = await db
      .maybeOne<{ id: string; duplicate_of: string | null }>(sql`
        SELECT id, duplicate_of FROM public.transactions
        WHERE household_id = ${householdId} AND id = ${parsed.data.manualId}`)
      .catch(() => null)
    if (manual && manual.duplicate_of === null) {
      return { ok: true, message: 'Keduanya sudah dipertahankan.' }
    }
    return fail('Pasangan itu tidak ditemukan lagi.', 'Mungkin sudah diselesaikan di tab lain.')
  }

  updateTag(txTag(householdId))
  return {
    ok: true,
    message: 'Keduanya dipertahankan sebagai dua transaksi berbeda.',
    applied: 1,
  }
}
