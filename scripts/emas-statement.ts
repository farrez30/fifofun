// Runs real Mandiri e-Statements through the TypeScript and the Rust
// pipelines and says, per file, whether they agree (ADR 0011). Local only:
// the statements are Farrez's own and never go into the repo.
//
//   STATEMENT_PASSWORD=... pnpm tsx scripts/emas-statement.ts <folder>
//
// The password comes from the environment, never from argv, which other
// processes and shell history can read. STATEMENT_OWN, a comma-separated list
// of the household's phone and account numbers, makes the own-transfer rules
// fire the way they do in the app; without it they are compared unmatched.
//
// Prints only the file name, the row count and yes or no. On a mismatch it
// prints where the results part and what kind of value sits on each side,
// never the value itself.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bothPipelines, firstDifference } from '@/lib/statement/fixtures/compare'
import { WALLET_ACCOUNT_KEYS, type ConversionOptions } from '@/lib/statement/to-ledger'
import { isEncryptedWorkbook } from '@/lib/xlsx/encrypted'

const folder = process.argv[2]
if (!folder || process.argv.length > 3) {
  console.error('Usage: STATEMENT_PASSWORD=... pnpm tsx scripts/emas-statement.ts <folder>')
  process.exit(2)
}

const password = process.env.STATEMENT_PASSWORD ?? null
const own = (process.env.STATEMENT_OWN ?? '').split(',').map((value) => value.trim()).filter(Boolean)

// What importStatement passes, minus the account lookups that need a database.
const options: ConversionOptions = {
  ownIdentifiers: own,
  ownAccounts: own,
  employerNames: [],
  accounts: { bankAccountId: 'mandiri', cashAccountId: 'cash', wallets: WALLET_ACCOUNT_KEYS },
}

const files = readdirSync(folder).filter((name) => name.toLowerCase().endsWith('.xlsx')).sort()
if (files.length === 0) {
  console.error(`No .xlsx in ${folder}`)
  process.exit(2)
}

let mismatches = 0
for (const name of files) {
  const bytes = new Uint8Array(readFileSync(join(folder, name)))
  const locked = isEncryptedWorkbook(bytes)
  if (locked && password === null) {
    console.log(`${name}  locked, set STATEMENT_PASSWORD`)
    continue
  }
  const { expected, actual } = bothPipelines(bytes, locked ? password : null, options)
  const difference = firstDifference(expected, actual)
  const rows = 'statement' in expected ? String(expected.statement.rows.length) : `- (${expected.error.kind})`
  console.log(`${name}  rows ${rows}  equal ${difference ? 'no' : 'yes'}`)
  if (difference) {
    mismatches++
    console.log(`  first difference ${difference}`)
  }
}

process.exitCode = mismatches > 0 ? 1 : 0
