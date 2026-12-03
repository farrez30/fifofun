import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { config } from 'dotenv'

/**
 * Fills a LOCAL database with about three months of plausible household
 * records, for looking at every screen with data in it.
 *
 * Everything lives in one household named HOUSEHOLD, so `pnpm db:hapus-dummy`
 * can remove it by that name alone. It refuses any host but localhost: the
 * repo is public and a real ledger is not a place for invented rows.
 *
 *   pnpm db:seed -- --setup-only --household "Rumah Contoh (data dummy)" --email a@contoh.test
 *   pnpm db:seed-dummy -- --email a@contoh.test --buat-pengguna
 *
 * `--buat-pengguna` creates the login too, with a random password written to
 * tmp/dummy-login.txt (gitignored) and never printed. Re-running is safe: every
 * transaction carries a `dummy:` dedupe key, so nothing is duplicated.
 *
 * The scenarios are the ones worth checking by eye: a category over its budget
 * and one with none, an overdrawn wallet, rows still waiting for review, money
 * held for a friend, a loan part repaid, a sen amount, a very long description
 * with markup in it, a soft-deleted row, and a month that has only just begun.
 */

export const HOUSEHOLD = 'Rumah Contoh (data dummy)'

type Cashflow =
  | 'income'
  | 'spending'
  | 'bills'
  | 'transfer'
  | 'invest_savings'
  | 'sinking_fund'
  | 'financial_goal'
  | 'from_asset'
  | 'debt_payment'
  | 'receivable_new'
  | 'receivable_settled'

interface Row {
  day: string
  time: string
  description: string
  rupiah: number
  cashflow: Cashflow
  category: string
  from?: string
  to?: string
  review?: boolean
  passThrough?: boolean
  deleted?: boolean
}

/** A small seeded generator, so two runs on the same day give the same ledger. */
function rng(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

export function buildRows(today: string): Row[] {
  // One generator per day, seeded by the date itself: a day gives the same
  // rows whichever window it falls in, so a later run adds new days and leaves
  // the old ones alone. Reassigned at the top of each day below.
  let next = rng(0)
  const between = (a: number, b: number) => Math.round((a + next() * (b - a)) / 1000) * 1000
  const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)]
  const rows: Row[] = []

  const end = new Date(`${today}T00:00:00Z`)
  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - 91)

  for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = iso(cursor)
    next = rng(Number(day.replaceAll('-', '')))
    const dom = cursor.getUTCDate()
    const dow = cursor.getUTCDay() // 0 Sunday
    const weekday = dow >= 1 && dow <= 5
    const add = (r: Omit<Row, 'day'>) => rows.push({ day, ...r })

    if (weekday) {
      add({ time: '12:20', description: pick(['Warteg Bahari', 'Nasi padang Sederhana', 'Soto Betawi H. Maman', 'Ayam geprek Bu Rini']), rupiah: between(24000, 56000), cashflow: 'spending', category: 'Makan/minum', from: pick(['gopay', 'mandiri', 'cash']) })
      if (next() < 0.4) add({ time: '15:45', description: pick(['Kopi Kenangan', 'Janji Jiwa', 'Es teh Solo']), rupiah: between(14000, 35000), cashflow: 'spending', category: 'Jajan', from: 'gopay' })
      if (next() < 0.55) add({ time: '07:40', description: 'Gojek ke kantor', rupiah: between(16000, 42000), cashflow: 'spending', category: 'Ojek & Taksi Online', from: 'gopay' })
      if (next() < 0.3) add({ time: '18:10', description: 'Parkir motor', rupiah: pick([2000, 3000, 5000]), cashflow: 'spending', category: 'Parkir & Tol', from: 'cash' })
    } else {
      add({ time: '19:30', description: pick(['Makan malam keluarga', 'Sate Taichan Senayan', 'Bakmi GM']), rupiah: between(60000, 180000), cashflow: 'spending', category: 'Makan/minum', from: 'mandiri' })
      if (dow === 6) add({ time: '10:15', description: pick(['Alfamart Ciputat', 'Indomaret Pesanggrahan']), rupiah: between(120000, 360000), cashflow: 'spending', category: 'Belanja Harian', from: 'mandiri' })
      if (dow === 0 && next() < 0.35) add({ time: '16:00', description: 'Tiket bioskop XXI', rupiah: between(80000, 140000), cashflow: 'spending', category: 'Bioskop & Tontonan', from: 'gopay' })
    }

    if (dom === 25) add({ time: '09:05', description: 'Gaji bulanan', rupiah: 9300000, cashflow: 'income', category: 'Gaji', to: 'mandiri' })
    if (dom === 1) {
      add({ time: '08:00', description: 'Bayar kos', rupiah: 2500000, cashflow: 'spending', category: 'Kos & Sewa', from: 'mandiri' })
      add({ time: '08:10', description: 'Setoran dana darurat', rupiah: 1000000, cashflow: 'invest_savings', category: 'Dana Darurat', from: 'mandiri' })
    }
    if (dom === 2) add({ time: '08:20', description: 'Beli reksadana pasar uang', rupiah: 750000, cashflow: 'invest_savings', category: 'Reksadana', from: 'mandiri' })
    if (dom === 26) {
      add({ time: '09:10', description: 'Setoran dana menikah', rupiah: 1500000, cashflow: 'financial_goal', category: 'Dana Menikah', from: 'mandiri' })
      add({ time: '09:12', description: 'Sisihkan pajak motor', rupiah: 200000, cashflow: 'sinking_fund', category: 'Pajak Kendaraan', from: 'mandiri' })
    }
    if (dom === 5) {
      add({ time: '08:30', description: 'Token listrik PLN', rupiah: between(180000, 320000), cashflow: 'bills', category: 'Listrik', from: 'mandiri' })
      add({ time: '08:35', description: 'IndiHome', rupiah: 389000, cashflow: 'bills', category: 'Internet & TV', from: 'mandiri' })
    }
    if (dom === 8) {
      add({ time: '06:00', description: 'Spotify Premium', rupiah: 54990, cashflow: 'bills', category: 'Langganan Spotify', from: 'mandiri' })
      add({ time: '06:01', description: 'YouTube Premium', rupiah: 59000, cashflow: 'bills', category: 'Langganan Youtube', from: 'mandiri' })
    }
    if (dom % 10 === 3) add({ time: '08:50', description: 'Top up GoPay', rupiah: between(200000, 500000), cashflow: 'transfer', category: 'Antar Account', from: 'mandiri', to: 'gopay' })
    if (dom === 15) add({ time: '11:00', description: 'Tarik tunai ATM', rupiah: 400000, cashflow: 'transfer', category: 'Antar Account', from: 'mandiri', to: 'cash' })
  }

  const ago = (n: number) => {
    const d = new Date(end)
    d.setUTCDate(d.getUTCDate() - n)
    return iso(d)
  }
  const special = (n: number, r: Omit<Row, 'day'>) => rows.push({ day: ago(n), ...r })

  // Edge cases, placed relative to today so they land in different months.
  special(60, { time: '14:20', description: 'Freelance desain logo', rupiah: 2750000, cashflow: 'income', category: 'Freelance', to: 'mandiri' })
  special(28, { time: '13:05', description: 'Freelance landing page', rupiah: 1800000, cashflow: 'income', category: 'Freelance', to: 'mandiri' })
  special(40, { time: '20:12', description: 'Keyboard mekanikal Keychron', rupiah: 3499000, cashflow: 'spending', category: 'Elektronik & Gadget', from: 'mandiri' })
  special(33, { time: '09:44', description: 'Belanja Tokopedia', rupiah: 121252.29, cashflow: 'spending', category: 'Belanja Harian', from: 'mandiri' })
  special(21, { time: '21:00', description: 'Café & Bakery "Rôti" 100% <b>enak</b> — brunch ulang tahun Nadia bersama teman kantor lama, patungan lalu dibagi rata lewat transfer, struk ada di grup', rupiah: 487000, cashflow: 'spending', category: 'Makan/minum', from: 'mandiri' })
  special(18, { time: '12:30', description: 'Titipan teman', rupiah: 200000, cashflow: 'spending', category: 'Belanja Harian', from: 'mandiri', passThrough: true })
  special(30, { time: '16:00', description: 'Talangan makan siang Budi', rupiah: 500000, cashflow: 'receivable_new', category: 'Piutang', from: 'mandiri' })
  special(12, { time: '10:00', description: 'Budi bayar sebagian', rupiah: 300000, cashflow: 'receivable_settled', category: 'Piutang', to: 'mandiri' })
  special(9, { time: '22:15', description: 'ShopeePay checkout', rupiah: 220000, cashflow: 'spending', category: 'Belanja Harian', from: 'shopeepay' })
  special(7, { time: '08:55', description: 'Transaksi belum jelas 1', rupiah: 45000, cashflow: 'spending', category: 'Other spending', from: 'mandiri', review: true })
  special(5, { time: '19:20', description: 'QRIS merchant tidak dikenal', rupiah: 78000, cashflow: 'spending', category: 'Other spending', from: 'mandiri', review: true })
  special(4, { time: '11:11', description: 'Transfer ke rekening asing', rupiah: 150000, cashflow: 'spending', category: 'Other spending', from: 'mandiri', review: true })
  special(3, { time: '12:00', description: 'Salah catat, dihapus', rupiah: 99000, cashflow: 'spending', category: 'Jajan', from: 'cash', deleted: true })
  // Pots: a one-off top-up with no target behind it, a goal that got a single
  // contribution, and money taken back out so the balance is not a pure sum.
  special(50, { time: '10:30', description: 'Sisa bonus ke tabungan', rupiah: 2400000, cashflow: 'invest_savings', category: 'Tabungan', from: 'mandiri' })
  special(45, { time: '10:00', description: 'DP awal dana mobil', rupiah: 3000000, cashflow: 'financial_goal', category: 'Dana Mobil', from: 'mandiri' })
  special(15, { time: '15:20', description: 'Ambil tabungan untuk servis besar', rupiah: 800000, cashflow: 'from_asset', category: 'Tabungan', to: 'mandiri' })
  special(1, { time: '09:30', description: 'Servis motor Honda', rupiah: 385000, cashflow: 'spending', category: 'Servis Kendaraan', from: 'mandiri' })
  special(0, { time: '08:10', description: 'Obat flu Apotek K24', rupiah: 64500, cashflow: 'spending', category: 'Obat & Apotek', from: 'cash' })
  return rows
}

/**
 * A key built from what the row says, not from where it sits in the list.
 * The window slides with today's date, so an index would shift every key by a
 * day and a second run would insert the whole ledger again. The same text on
 * the same minute (two coffees) gets a counter.
 */
export function dedupeKeys(rows: Row[]): string[] {
  const seen = new Map<string, number>()
  return rows.map((r) => {
    const base = `dummy:${r.day}T${r.time}:${r.category}:${r.description}:${r.rupiah}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base}#${n}`
  })
}

/** Monthly budgets per category; two of them are tight on purpose. */
const BUDGETS: Record<string, number> = {
  'Makan/minum': 1200000,
  Jajan: 400000,
  'Belanja Harian': 900000,
  'Ojek & Taksi Online': 500000,
  'Parkir & Tol': 100000,
  'Bioskop & Tontonan': 300000,
  'Kos & Sewa': 2500000,
  Listrik: 350000,
  'Internet & TV': 389000,
  'Langganan Spotify': 54990,
  'Langganan Youtube': 59000,
}

/**
 * Where some of the merchants are (Jakarta and around). Roughly two thirds of
 * them get a point; the rest wait in the Peta queue, and one is marked as having
 * no place at all (sells online), so every state of the screen has something.
 */
const PLACES: Record<string, { lat: number; lng: number; address: string } | 'tanpa'> = {
  'Warteg Bahari': { lat: -6.3126, lng: 106.7539, address: 'Ciputat, Tangerang Selatan' },
  'Nasi padang Sederhana': { lat: -6.2441, lng: 106.7993, address: 'Blok M, Jakarta Selatan' },
  'Soto Betawi H. Maman': { lat: -6.2605, lng: 106.8137, address: 'Kemang, Jakarta Selatan' },
  'Kopi Kenangan': { lat: -6.2272, lng: 106.8014, address: 'Senayan, Jakarta Pusat' },
  'Janji Jiwa': { lat: -6.2297, lng: 106.831, address: 'Kuningan, Jakarta Selatan' },
  'Alfamart Ciputat': { lat: -6.3098, lng: 106.7581, address: 'Ciputat, Tangerang Selatan' },
  'Indomaret Pesanggrahan': { lat: -6.2478, lng: 106.762, address: 'Pesanggrahan, Jakarta Selatan' },
  'Sate Taichan Senayan': { lat: -6.2279, lng: 106.8021, address: 'Senayan, Jakarta Pusat' },
  'Bakmi GM': { lat: -6.2262, lng: 106.8567, address: 'Tebet, Jakarta Selatan' },
  'Servis motor Honda': { lat: -6.2935, lng: 106.7412, address: 'Pamulang, Tangerang Selatan' },
  'ShopeePay checkout': 'tanpa',
}

const FUND_TARGETS: [Cashflow, string, { target?: number; month?: string; planned?: number }][] = [
  ['invest_savings', 'Dana Darurat', { target: 12000000, month: '2027-06', planned: 1000000 }],
  ['invest_savings', 'Reksadana', { target: 10000000, planned: 750000 }],
  ['sinking_fund', 'Pajak Kendaraan', { target: 600000, month: '2027-03' }],
  ['financial_goal', 'Dana Menikah', { target: 60000000, month: '2028-06', planned: 1500000 }],
  ['financial_goal', 'Dana Mobil', { target: 20000000, month: '2026-10' }],
  ['financial_goal', 'Dana Rumah', { target: 300000000, month: '2032-12' }],
]

const OPENING: Record<string, number> = { mandiri: 8500000, cash: 400000, gopay: 150000, dana: 0, shopeepay: 0 }

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main(): Promise<void> {
  config({ path: '.env.local', quiet: true })
  const url = process.env.DATABASE_URL ?? ''
  const host = url ? new URL(url).hostname : ''
  if (!['localhost', '127.0.0.1', '::1'].includes(host) && !process.env.DUMMY_ALLOW_REMOTE) {
    console.error(`Menolak: DATABASE_URL menunjuk "${host || 'kosong'}". Data dummy hanya untuk database lokal.`)
    process.exit(1)
  }

  const { and, eq } = await import('drizzle-orm')
  const { db, schema } = await import('./client')
  const { asService, sql } = await import('./query')

  const [household] = await db.select().from(schema.households).where(eq(schema.households.name, HOUSEHOLD)).limit(1)
  if (!household) {
    console.error(`Rumah tangga "${HOUSEHOLD}" belum ada. Jalankan dulu:\n  pnpm db:seed -- --setup-only --household "${HOUSEHOLD}" --email <email>`)
    process.exit(1)
  }

  const email = arg('--email')
  if (email && process.argv.includes('--buat-pengguna')) {
    const { hashPassword } = await import('better-auth/crypto')
    const existing = await asService.maybeOne<{ id: string }>(sql`SELECT id FROM auth.users WHERE lower(email) = lower(${email}) LIMIT 1`)
    if (existing) {
      console.log(`Pengguna ${email} sudah ada; sandinya tidak diubah.`)
    } else {
      const password = randomBytes(12).toString('base64url')
      const user = await asService.one<{ id: string }>(
        sql`INSERT INTO auth.users (name, email, email_verified) VALUES ('Pengguna Contoh', ${email}, true) RETURNING id`,
      )
      await asService.rows(
        sql`INSERT INTO auth.accounts (account_id, provider_id, user_id, password) VALUES (${user.id}, 'credential', ${user.id}, ${await hashPassword(password)})`,
      )
      await db.insert(schema.householdMembers).values({ householdId: household.id, userId: user.id, role: 'owner' }).onConflictDoNothing()
      mkdirSync('tmp', { recursive: true })
      writeFileSync('tmp/dummy-login.txt', `${email}\n${password}\n`)
      console.log('Pengguna dibuat. Email dan sandi ada di tmp/dummy-login.txt (tidak dicetak).')
    }
  }

  const accounts = await db.select().from(schema.accounts).where(eq(schema.accounts.householdId, household.id))
  const accountId = new Map(accounts.flatMap((a) => (a.key ? [[a.key, a.id] as const] : [])))
  const categories = await db.select().from(schema.categories).where(eq(schema.categories.householdId, household.id))
  const categoryId = (name: string, cashflow: string) => {
    const hit = categories.find((c) => c.name === name && c.cashflow === cashflow) ?? categories.find((c) => c.name === name)
    if (!hit) throw new Error(`Kategori tidak ada di seed: ${name}`)
    return hit.id
  }

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
  const rows = buildRows(today)
  const openedAt = new Date(`${rows.reduce((a, r) => (r.day < a ? r.day : a), today)}T00:00:00+07:00`)

  for (const [key, rupiah] of Object.entries(OPENING)) {
    const id = accountId.get(key)
    if (id) await db.update(schema.accounts).set({ openingBalance: BigInt(Math.round(rupiah * 100)), openingBalanceAt: openedAt }).where(eq(schema.accounts.id, id))
  }

  const sen = (rupiah: number) => BigInt(Math.round(rupiah * 100))
  const keys = dedupeKeys(rows)
  const values = rows.map((r, i) => ({
    householdId: household.id,
    occurredAt: new Date(`${r.day}T${r.time}:00+07:00`),
    description: r.description,
    amount: sen(r.rupiah),
    cashflow: r.cashflow,
    categoryId: categoryId(r.category, r.cashflow),
    fromAccountId: r.from ? (accountId.get(r.from) ?? null) : null,
    toAccountId: r.to ? (accountId.get(r.to) ?? null) : null,
    source: 'manual' as const,
    dedupeKey: keys[i],
    isPassThrough: r.passThrough ?? false,
    needsReview: r.review ?? false,
    confirmedAt: r.review ? null : new Date(`${r.day}T${r.time}:00+07:00`),
    deletedAt: r.deleted ? new Date() : null,
  }))
  for (let at = 0; at < values.length; at += 200) {
    await db.insert(schema.transactions).values(values.slice(at, at + 200)).onConflictDoNothing()
  }

  // Places: keyed the way the Peta screen keys them, so a point lands on the
  // transactions it belongs to.
  const { placeKey } = await import('@/lib/ledger/places')
  const placed = new Map<string, { label: string; place: (typeof PLACES)[string] }>()
  for (const [i, r] of rows.entries()) {
    const place = PLACES[r.description]
    if (!place) continue
    const key = placeKey({
      id: String(i),
      description: r.description,
      amount: sen(r.rupiah),
      cashflow: r.cashflow,
      occurredAt: new Date(`${r.day}T${r.time}:00+07:00`),
      categoryName: r.category,
      source: 'manual',
      isPassThrough: r.passThrough,
    })
    if (key) placed.set(key, { label: r.description, place })
  }
  const locationRows = [...placed].map(([merchantKey, { label, place }]) => ({
    householdId: household.id,
    merchantKey,
    label,
    address: place === 'tanpa' ? null : place.address,
    lat: place === 'tanpa' ? null : place.lat,
    lng: place === 'tanpa' ? null : place.lng,
    source: 'riset',
  }))
  if (locationRows.length) await db.insert(schema.merchantLocations).values(locationRows).onConflictDoNothing()

  const months = [...new Set(rows.map((r) => r.day.slice(0, 7)))]
  const budgetRows = months.flatMap((period) =>
    Object.entries(BUDGETS).map(([name, rupiah]) => ({
      householdId: household.id,
      period,
      categoryId: categoryId(name, categories.find((c) => c.name === name && ['spending', 'bills'].includes(c.cashflow))?.cashflow ?? 'spending'),
      amount: sen(rupiah),
    })),
  )
  await db.insert(schema.budgets).values(budgetRows).onConflictDoNothing()

  // Targets for the Dana screen, one of every shape: far off with a plan, no
  // deadline, already reached, deadline gone by, nothing put in yet, no target.
  for (const [cashflow, name, f] of FUND_TARGETS) {
    await db
      .update(schema.categories)
      .set({
        targetAmount: f.target ? sen(f.target) : null,
        targetMonth: f.month ?? null,
        plannedMonthly: f.planned ? sen(f.planned) : null,
      })
      .where(and(eq(schema.categories.householdId, household.id), eq(schema.categories.cashflow, cashflow), eq(schema.categories.name, name)))
  }

  const [{ count }] = await asService.rows<{ count: string }>(
    sql`SELECT count(*)::text AS count FROM public.transactions WHERE household_id = ${household.id} AND dedupe_key LIKE 'dummy:%'`,
  )
  console.log(`${count} transaksi dummy, ${budgetRows.length} anggaran, ${locationRows.length} titik tempat, ${months.length} bulan (${months.join(', ')}).`)
  process.exit(0)
}

if (process.argv[1]?.includes('seed-dummy')) {
  main().catch((error: unknown) => {
    console.error('Gagal:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
