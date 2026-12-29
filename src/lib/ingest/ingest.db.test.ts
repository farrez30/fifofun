import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The email ingest (ADR 0012) against a real, migrated Postgres: dedupe,
 * folding into statement rows, receipts, and the first-answer-wins lock.
 * These are the behaviours a stub would only pretend to have.
 *
 *   pnpm test:db   (DATABASE_URL on localhost, after db:migrate)
 *
 * Every test runs in its own household and afterAll deletes them all.
 * Expected values are written out by hand.
 */

// Each test runs a few dozen statements, each its own transaction on a local socket.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

const url = process.env.DATABASE_POOL_URL ?? process.env.DATABASE_URL ?? ''
const host = url ? new URL(url).hostname : ''
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error(`ingest.db.test.ts only runs against a local database, not "${host || 'unset'}"`)
}

const { asService, insertInto, sql } = await import('@/db/query')
const { ingest, ASK_WITHIN_MS } = await import('./write')
const { answerPrompt, findTypedCategory, merchantWords, ruleFromPrompt, suggestedCategories, awaitText, waitingPrompt } = await import('./answer')
const { foldEmailTwins } = await import('./fold')
const { loadView } = await import('./ask')
const { parseItems } = await import('./contract')

const NOW = Date.UTC(2026, 10, 27, 16, 0)
const RECENT = NOW - 60 * 60 * 1000
const homes: string[] = []

let home = ''
let mandiri = ''
let gopay = ''
let makan = ''
let jajan = ''
let listrik = ''
let gaji = ''
let antar = ''

async function category(name: string, cashflow: string): Promise<string> {
  return (await asService.one<{ id: string }>(insertInto('categories', { household_id: home, name, cashflow }))).id
}

beforeEach(async () => {
  home = (await asService.one<{ id: string }>(insertInto('households', { name: `Ingest ${randomUUID().slice(0, 8)}` }))).id
  homes.push(home)
  mandiri = (await asService.one<{ id: string }>(insertInto('accounts', { household_id: home, name: 'Bank Mandiri', kind: 'bank', key: 'mandiri' }))).id
  gopay = (await asService.one<{ id: string }>(insertInto('accounts', { household_id: home, name: 'GoPay', kind: 'ewallet', key: 'gopay' }))).id
  makan = await category('Makan/minum', 'spending')
  jajan = await category('Jajan', 'spending')
  listrik = await category('Listrik', 'bills')
  gaji = await category('Gaji', 'income')
  antar = await category('Antar Account', 'transfer')
})

afterAll(async () => {
  for (const id of homes) await asService.rows(sql`DELETE FROM public.households WHERE id = ${id}`)
})

const money = (over: Record<string, unknown> = {}) => ({
  source: 'mandiri', ref: `MDR-${randomUUID().slice(0, 12)}`, ts: RECENT, kind: 'expense',
  amount: 40_175, merchant: 'WARUNG CONTOH', note: 'makan siang', ...over,
})

async function run(...raw: Record<string, unknown>[]) {
  const { items, rejected } = parseItems(raw)
  expect(rejected).toEqual([])
  return ingest(asService, home, items, NOW)
}

async function emailRows() {
  return asService.rows<Record<string, unknown>>(sql`
    SELECT id, cashflow, from_account_id, to_account_id, category_id, needs_review, confirmed_at, deleted_at,
           duplicate_of, note, amount::text AS amount, source
    FROM public.transactions WHERE household_id = ${home} AND source = 'email' ORDER BY occurred_at`)
}

async function prompts() {
  return asService.rows<{ id: string; kind: string; status: string; transaction_id: string }>(sql`
    SELECT id, kind, status, transaction_id FROM public.category_prompts WHERE household_id = ${home}`)
}

async function statementRow(minuteOffset: number, rupiah = 40_175, note: string | null = null): Promise<string> {
  return (await asService.one<{ id: string }>(sql`
    INSERT INTO public.transactions (household_id, occurred_at, description, amount, cashflow, from_account_id, source, dedupe_key, note)
    VALUES (${home}, ${new Date(RECENT + minuteOffset * 60_000).toISOString()}, 'QR 123 WARUNG CONT', ${String(rupiah * 100)},
            'spending', ${mandiri}, 'xlsx', ${`xlsx:${randomUUID()}`}, ${note})
    RETURNING id`)).id
}

describe('writing money items', () => {
  it('saves a recent expense for review, in sen, with a category question', async () => {
    const result = await run(money())
    expect(result.outcomes.map((o) => o.result)).toEqual(['inserted'])
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'spending', from_account_id: mandiri, to_account_id: null, needs_review: true, amount: '4017500', note: 'makan siang' })
    expect(await prompts()).toMatchObject([{ kind: 'category', status: 'open', transaction_id: row!.id }])
    expect(result.promptIds).toHaveLength(1)
  })

  it('files an old backfilled row quietly, without a question', async () => {
    await run(money({ ts: NOW - ASK_WITHIN_MS - 1 }))
    expect(await emailRows()).toHaveLength(1)
    expect(await prompts()).toEqual([])
  })

  it('writes nothing the second time the same batch arrives', async () => {
    const item = money()
    await run(item)
    const again = await run(item)
    expect(again.outcomes.map((o) => o.result)).toEqual(['duplicate'])
    expect(await emailRows()).toHaveLength(1)
    expect(await prompts()).toHaveLength(1)
  })

  it('skips a failed payment and reports a source without an account', async () => {
    const result = await run(money({ status: 'failed' }), money({ source: 'bca' }))
    expect(result.outcomes.map((o) => [o.result, o.reason])).toEqual([
      ['skipped', 'status failed'],
      ['error', 'no account with import key bca'],
    ])
    expect(await emailRows()).toEqual([])
  })

  it('records a top-up to a known wallet as a transfer, settled, with no question', async () => {
    await run(money({ kind: 'transfer', merchant: 'GoPay', note: 'Top-up', to_hint: 'GoPay', amount: 500_000 }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'transfer', from_account_id: mandiri, to_account_id: gopay, category_id: antar, needs_review: false })
    expect(row!.confirmed_at).not.toBeNull()
    expect(await prompts()).toEqual([])
  })

  it('asks where a transfer went when the hint names no account', async () => {
    await run(money({ kind: 'transfer', to_hint: 'Bank Antah', amount: 1_000_000 }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'spending', to_account_id: null, needs_review: true })
    expect(await prompts()).toMatchObject([{ kind: 'account', status: 'open' }])
  })

  const account = async (name: string, kind: string, key: string | null = null) =>
    (await asService.one<{ id: string }>(insertInto('accounts', { household_id: home, name, kind, key }))).id

  // Agent OS sends an own-name transfer as `transfer` with no to_hint; only the payer's note names the bank.
  it.each(['trf ke bca', 'Nabung ke BCA'])('records an own-account transfer noted "%s" as a transfer to BCA', async (note) => {
    const bca = await account('BCA', 'bank', 'bca')
    await run(money({ kind: 'transfer', merchant: 'PEMILIK CONTOH', note, amount: 8_000_000 }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'transfer', from_account_id: mandiri, to_account_id: bca, category_id: antar, needs_review: false })
    expect(await prompts()).toEqual([])
  })

  it('leaves a payment to somebody else as spending even when its note says ke bca', async () => {
    await account('BCA', 'bank', 'bca')
    await run(money({ kind: 'expense', merchant: 'PENERIMA CONTOH', note: 'trf ke bca' }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'spending', to_account_id: null, needs_review: true })
    expect(await prompts()).toMatchObject([{ kind: 'category' }])
  })

  it('trusts the hint over the note', async () => {
    await account('BCA', 'bank', 'bca')
    await run(money({ kind: 'transfer', to_hint: 'GoPay', note: 'ganti uang ke bca' }))
    expect((await emailRows())[0]).toMatchObject({ to_account_id: gopay })
  })

  it('asks, rather than reading the note, when the hint names a wallet the household lacks', async () => {
    await account('BCA', 'bank', 'bca')
    await run(money({ kind: 'transfer', to_hint: 'DANA', note: 'ganti uang ke bca' }))
    expect((await emailRows())[0]).toMatchObject({ cashflow: 'spending', to_account_id: null })
    expect(await prompts()).toMatchObject([{ kind: 'account' }])
  })

  it('offers every active account in an account question, banks first, so BCA is always there', async () => {
    const bca = await account('BCA', 'bank', 'bca')
    const archived = await account('Rekening Lama', 'bank')
    await asService.rows(sql`UPDATE public.accounts SET archived_at = now() WHERE id = ${archived}`)
    // Nine wallets that all have incoming money, BCA none: usage order alone would push it off.
    for (let i = 1; i <= 9; i++) {
      const wallet = await account(`Dompet ${i}`, 'ewallet')
      await asService.rows(sql`
        INSERT INTO public.transactions (household_id, occurred_at, description, amount, cashflow, to_account_id, source)
        VALUES (${home}, ${new Date(RECENT - 86_400_000).toISOString()}, 'isi', 100, 'income', ${wallet}, 'manual')`)
    }
    await run(money({ kind: 'transfer', note: '' }))
    const [prompt] = await prompts()
    const names = (await loadView(asService, home, prompt!.id))!.options.map((o) => o.name)
    expect(names[0]).toBe('BCA')
    expect(names).toEqual(['BCA', 'Dompet 1', 'Dompet 2', 'Dompet 3', 'Dompet 4', 'Dompet 5', 'Dompet 6', 'Dompet 7', 'Dompet 8', 'Dompet 9', 'GoPay'])
    expect((await loadView(asService, home, prompt!.id))!.options[0]!.id).toBe(bca)
  })

  it('applies a household rule and keeps its cashflow', async () => {
    await asService.rows(sql`
      INSERT INTO public.categorization_rules (household_id, match_type, pattern, category_id, cashflow)
      VALUES (${home}, 'contains', 'pln', ${listrik}, 'bills')`)
    await run(money({ merchant: 'PLN PRABAYAR', note: '' }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ category_id: listrik, cashflow: 'bills', needs_review: true })
  })

  it('turns the Agent OS hint into a first guess when no rule matched, still for review', async () => {
    await run(money({ category_hint: 'Food' }), money({ category_hint: 'Unknown', ref: 'MDR-hint-none-01', ts: RECENT + 1000 }))
    const rows = await emailRows()
    expect(rows.map((r) => [r.category_id, r.needs_review])).toEqual([
      [makan, true],
      [null, true],
    ])
  })

  it('records income on the destination side', async () => {
    await run(money({ kind: 'income', merchant: 'PT CONTOH', note: 'gaji' }))
    const [row] = await emailRows()
    expect(row).toMatchObject({ cashflow: 'income', from_account_id: null, to_account_id: mandiri })
  })
})

describe('when the statement already holds the movement', () => {
  it('folds the email into its one statement twin and gives it the payer note', async () => {
    const twin = await statementRow(3)
    const result = await run(money())
    expect(result.outcomes.map((o) => o.result)).toEqual(['merged'])
    const [row] = await emailRows()
    expect(row!.deleted_at).not.toBeNull()
    expect(row!.duplicate_of).toBe(twin)
    const statement = await asService.one<{ note: string | null }>(sql`SELECT note FROM public.transactions WHERE id = ${twin}`)
    expect(statement.note).toBe('makan siang')
    expect(await prompts()).toEqual([])
  })

  it('keeps a note the household already wrote on the statement row', async () => {
    const twin = await statementRow(3, 40_175, 'traktir teman')
    await run(money())
    const statement = await asService.one<{ note: string | null }>(sql`SELECT note FROM public.transactions WHERE id = ${twin}`)
    expect(statement.note).toBe('traktir teman')
  })

  it('does not guess between two equal statement rows', async () => {
    await statementRow(-10)
    await statementRow(20)
    const result = await run(money())
    expect(result.outcomes.map((o) => o.result)).toEqual(['inserted'])
  })

  it('does not fold into a statement row of another amount or outside the window', async () => {
    await statementRow(3, 40_000)
    await statementRow(120)
    expect((await run(money())).outcomes.map((o) => o.result)).toEqual(['inserted'])
  })
})

describe('receipts', () => {
  it('attaches a receipt to the one row it describes, in either order', async () => {
    const first = await run(
      { source: 'esb', ref: 'ESB-0001', ts: RECENT + 30 * 60_000, kind: 'detail', amount: 40_175, merchant: 'Resto Contoh', note: '2 item' },
      money(),
    )
    expect(first.outcomes.map((o) => o.result)).toEqual(['attached', 'inserted'])
    const later = await run({ source: 'pln', ref: 'PLN-0001', ts: RECENT, kind: 'detail', amount: 203_000, merchant: 'Token' })
    expect(later.outcomes.map((o) => o.result)).toEqual(['unmatched'])
    await run(money({ amount: 203_000, merchant: 'PLN', ts: RECENT + 2 * 60_000 }))
    const details = await asService.rows<{ source: string; transaction_id: string | null }>(sql`
      SELECT source, transaction_id FROM public.transaction_details WHERE household_id = ${home} ORDER BY source`)
    expect(details.every((d) => d.transaction_id !== null)).toBe(true)
  })

  it('leaves a receipt loose when two payments could be it', async () => {
    await run(money(), money({ ts: RECENT + 60_000 }))
    const result = await run({ source: 'esb', ref: 'ESB-0002', ts: RECENT, kind: 'detail', amount: 40_175, merchant: 'Resto' })
    expect(result.outcomes.map((o) => o.result)).toEqual(['unmatched'])
  })

  it('never turns a receipt into a transaction', async () => {
    await run({ source: 'shopee', ref: 'SHP-0001', ts: RECENT, kind: 'detail', amount: 99_000, merchant: 'Toko' })
    expect(await emailRows()).toEqual([])
  })
})

describe('answering', () => {
  it('applies the first answer and tells the second what was chosen', async () => {
    await run(money())
    const [prompt] = await prompts()
    const [a, b] = await Promise.all([
      answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: makan }, 'telegram'),
      answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: jajan }, 'agentos'),
    ])
    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual(['already', 'applied'])
    const [row] = await emailRows()
    const winner = a.status === 'applied' ? makan : jajan
    expect(row).toMatchObject({ category_id: winner, needs_review: false })
    const loser = a.status === 'already' ? a : b
    expect(loser.status === 'already' && loser.label).toMatch(/\(lewat (Telegram|Agent OS)\)/)
  })

  it('moves the cashflow with the category, inside the same direction', async () => {
    await run(money())
    const [prompt] = await prompts()
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: listrik }, 'telegram')).status).toBe('applied')
    expect((await emailRows())[0]).toMatchObject({ cashflow: 'bills', category_id: listrik })
  })

  it('refuses an income category on money that left, and leaves the question open', async () => {
    await run(money())
    const [prompt] = await prompts()
    const result = await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: gaji }, 'telegram')
    expect(result.status).toBe('refused')
    expect((await prompts())[0]!.status).toBe('open')
  })

  it('refuses a category from another household', async () => {
    await run(money())
    const [prompt] = await prompts()
    const ownHome = home
    home = (await asService.one<{ id: string }>(insertInto('households', { name: 'Lain' }))).id
    homes.push(home)
    const foreign = await category('Makan/minum', 'spending')
    home = ownHome
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: foreign }, 'telegram')).status).toBe('refused')
  })

  it('cannot reach a prompt through another household', async () => {
    await run(money())
    const [prompt] = await prompts()
    expect((await answerPrompt(asService, randomUUID(), prompt!.id, { type: 'skip' }, 'agentos')).status).toBe('missing')
  })

  it('turns an account answer into a transfer', async () => {
    await run(money({ kind: 'transfer', to_hint: 'entah', amount: 1_000_000 }))
    const [prompt] = await prompts()
    const result = await answerPrompt(asService, home, prompt!.id, { type: 'account', accountId: gopay }, 'telegram')
    expect(result).toMatchObject({ status: 'applied', label: 'ke GoPay' })
    expect((await emailRows())[0]).toMatchObject({ cashflow: 'transfer', to_account_id: gopay, category_id: antar, needs_review: false })
  })

  it('reshapes an account question into a category question', async () => {
    await run(money({ kind: 'transfer', to_hint: 'entah' }))
    const [prompt] = await prompts()
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'spending' }, 'telegram')).status).toBe('reshaped')
    expect((await prompts())[0]).toMatchObject({ kind: 'category', status: 'open' })
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: makan }, 'telegram')).status).toBe('applied')
  })

  it('leaves a skipped row for review', async () => {
    await run(money())
    const [prompt] = await prompts()
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'skip' }, 'telegram')).status).toBe('skipped')
    expect((await emailRows())[0]).toMatchObject({ needs_review: true, category_id: null })
  })

  it('finds a typed category by exact name, then prefix, then substring', async () => {
    await run(money())
    const [prompt] = await prompts()
    expect((await findTypedCategory(asService, home, prompt!.id, 'jajan')).map((c) => c.id)).toEqual([jajan])
    expect((await findTypedCategory(asService, home, prompt!.id, 'makan')).map((c) => c.id)).toEqual([makan])
    expect((await findTypedCategory(asService, home, prompt!.id, 'minum')).map((c) => c.id)).toEqual([makan])
    // Gaji is income: not offered for money that left.
    expect(await findTypedCategory(asService, home, prompt!.id, 'gaji')).toEqual([])
  })

  it('waits for typed text in one chat at a time', async () => {
    await run(money(), money({ ref: 'MDR-second-0001' }))
    const [p1, p2] = await prompts()
    expect(await awaitText(asService, home, p1!.id, '111')).toBe(true)
    expect(await awaitText(asService, home, p2!.id, '111')).toBe(true)
    expect(await waitingPrompt(asService, home, '111')).toBe(p2!.id)
    expect(await waitingPrompt(asService, home, '222')).toBeNull()
  })

  it('suggests what the same merchant was filed under before', async () => {
    await asService.rows(sql`
      INSERT INTO public.transactions (household_id, occurred_at, description, amount, cashflow, category_id, from_account_id, source, confirmed_at)
      VALUES (${home}, ${new Date(RECENT - 86_400_000).toISOString()}, 'WARUNG CONTOH', 100, 'spending', ${jajan}, ${mandiri}, 'manual', now())`)
    await run(money())
    const [prompt] = await prompts()
    const suggestions = await suggestedCategories(asService, home, prompt!.id)
    expect(suggestions[0]!.id).toBe(jajan)
    expect(suggestions.map((s) => s.id)).not.toContain(gaji)
  })

  it('suggests what a differently spelled copy of the merchant was filed under', async () => {
    // Mandiri's email and BCA's spell one shop differently; the shared word is enough.
    await asService.rows(sql`
      INSERT INTO public.transactions (household_id, occurred_at, description, amount, cashflow, category_id, from_account_id, source, confirmed_at)
      VALUES (${home}, ${new Date(RECENT - 86_400_000).toISOString()}, 'Resto Crisbar Mrcbuana JAKARTA BARAT', 100, 'spending', ${makan}, ${mandiri}, 'manual', now())`)
    // Jajan is used more overall, so only the merchant match can put Makan/minum first.
    for (const name of ['KEDAI SATU', 'KEDAI DUA', 'KEDAI TIGA']) {
      await asService.rows(sql`
        INSERT INTO public.transactions (household_id, occurred_at, description, amount, cashflow, category_id, from_account_id, source, confirmed_at)
        VALUES (${home}, ${new Date(RECENT - 86_400_000).toISOString()}, ${name}, 100, 'spending', ${jajan}, ${mandiri}, 'manual', now())`)
    }
    await run(money({ merchant: 'AYAM CRISBAR MERCUBUANA', ref: 'MDR-crisbar-0001' }))
    const [prompt] = await prompts()
    expect((await suggestedCategories(asService, home, prompt!.id))[0]!.id).toBe(makan)
  })

  it('does not treat a shared place or channel word as the same merchant', () => {
    expect(merchantWords('APOTEK SEHAT JAKARTA BARAT')).toEqual(['apotek', 'sehat'])
    expect(merchantWords('Resto Crisbar Mrcbuana JAKARTA BARAT')).toEqual(['mrcbuana', 'crisbar'])
    expect(merchantWords('QRIS 50% OFF')).toEqual([])
  })

  it('makes a rule from an answer, once', async () => {
    await run(money())
    const [prompt] = await prompts()
    await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: makan }, 'telegram')
    expect(await ruleFromPrompt(asService, home, prompt!.id)).toBe('"warung contoh" langsung masuk Makan/minum')
    await ruleFromPrompt(asService, home, prompt!.id)
    const rules = await asService.rows(sql`SELECT pattern FROM public.categorization_rules WHERE household_id = ${home}`)
    expect(rules).toEqual([{ pattern: 'warung contoh' }])
  })
})

describe('folding at statement import', () => {
  async function written(minuteOffset: number, rupiah = 40_175) {
    const id = await statementRow(minuteOffset, rupiah)
    return asService.one<{ id: string; occurred_at: string; amount: number; from_account_id: string; to_account_id: null }>(sql`
      SELECT id, occurred_at, amount, from_account_id, to_account_id FROM public.transactions WHERE id = ${id}`)
  }

  it('carries the category answered in chat onto the statement row', async () => {
    await run(money())
    const [prompt] = await prompts()
    await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: makan }, 'telegram')
    const row = await written(2)
    expect(await foldEmailTwins(asService, home, [row], new Date(NOW))).toBe(1)
    const statement = await asService.one<Record<string, unknown>>(sql`
      SELECT category_id, note, needs_review, confirmed_at FROM public.transactions WHERE id = ${row.id}`)
    expect(statement).toMatchObject({ category_id: makan, note: 'makan siang', needs_review: false })
    const [email] = await emailRows()
    expect(email).toMatchObject({ duplicate_of: row.id })
    expect(email!.deleted_at).not.toBeNull()
  })

  it('lets a question answered after the fold land on the statement row', async () => {
    await run(money())
    const [prompt] = await prompts()
    const row = await written(2)
    await foldEmailTwins(asService, home, [row], new Date(NOW))
    expect((await answerPrompt(asService, home, prompt!.id, { type: 'category', categoryId: jajan }, 'telegram')).status).toBe('applied')
    const statement = await asService.one<{ category_id: string }>(sql`SELECT category_id FROM public.transactions WHERE id = ${row.id}`)
    expect(statement.category_id).toBe(jajan)
  })

  it('does not carry an unanswered guess over the statement', async () => {
    await run(money())
    const row = await written(2)
    await foldEmailTwins(asService, home, [row], new Date(NOW))
    const statement = await asService.one<{ category_id: string | null }>(sql`SELECT category_id FROM public.transactions WHERE id = ${row.id}`)
    expect(statement.category_id).toBeNull()
  })

  it('folds nothing when two emails and two statement rows could pair either way', async () => {
    await run(money(), money({ ts: RECENT + 30 * 60_000 }))
    const rows = [await written(2), await written(31)]
    expect(await foldEmailTwins(asService, home, rows, new Date(NOW))).toBe(0)
    expect((await emailRows()).every((r) => r.deleted_at === null)).toBe(true)
  })
})
