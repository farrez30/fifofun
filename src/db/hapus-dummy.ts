import { config } from 'dotenv'

/**
 * Removes the household `seed-dummy.ts` made, and the sample login if asked.
 * Dry run unless `--ya` is passed, and refuses any host but localhost.
 *
 *   pnpm db:hapus-dummy               # says what it would delete
 *   pnpm db:hapus-dummy -- --ya       # deletes
 *   pnpm db:hapus-dummy -- --ya --email a@contoh.test
 */
async function main(): Promise<void> {
  config({ path: '.env.local', quiet: true })
  const url = process.env.DATABASE_URL ?? ''
  const host = url ? new URL(url).hostname : ''
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    console.error(`Menolak: DATABASE_URL menunjuk "${host || 'kosong'}", bukan database lokal.`)
    process.exit(1)
  }

  const { asService, sql } = await import('./query')
  const { HOUSEHOLD } = await import('./seed-dummy')
  const apply = process.argv.includes('--ya')
  const at = process.argv.indexOf('--email')
  const email = at >= 0 ? process.argv[at + 1] : undefined

  const homes = await asService.rows<{ id: string }>(sql`SELECT id FROM public.households WHERE name = ${HOUSEHOLD}`)
  const ids = homes.map((h) => h.id)
  const [{ count }] = ids.length
    ? await asService.rows<{ count: string }>(sql`SELECT count(*)::text AS count FROM public.transactions WHERE household_id = ANY(${sql.param(ids)}::uuid[])`)
    : [{ count: '0' }]
  console.log(`${ids.length} rumah tangga "${HOUSEHOLD}", ${count} transaksi${email ? `, pengguna ${email}` : ''}.`)
  if (!apply) {
    console.log('Dry run. Tambahkan --ya untuk menghapus.')
    process.exit(0)
  }

  if (ids.length) {
    // transactions → accounts is ON DELETE RESTRICT, so transactions go first.
    await asService.rows(sql`DELETE FROM public.transactions WHERE household_id = ANY(${sql.param(ids)}::uuid[])`)
    await asService.rows(sql`DELETE FROM public.households WHERE id = ANY(${sql.param(ids)}::uuid[])`)
  }
  if (email) {
    await asService.rows(sql`DELETE FROM auth.accounts WHERE user_id IN (SELECT id FROM auth.users WHERE lower(email) = lower(${email}))`)
    await asService.rows(sql`DELETE FROM auth.users WHERE lower(email) = lower(${email})`)
  }
  console.log('Terhapus.')
  process.exit(0)
}

main().catch((error: unknown) => {
  console.error('Gagal:', error instanceof Error ? error.message : error)
  process.exit(1)
})
