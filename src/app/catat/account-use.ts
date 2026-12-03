/**
 * Accounts in the order somebody reaches for them.
 *
 * The recent manual entries are the best evidence of that: they are what this
 * page wrote, so an account that keeps turning up there is one the person types
 * for. An account never used keeps the order it came in, after the used ones,
 * and a tie is broken the same way so the row does not shuffle between visits.
 */
export function rankByUse<T extends { id: string }>(
  accounts: T[],
  rows: { fromAccountId: string | null; toAccountId: string | null }[],
): T[] {
  const uses = new Map<string, number>()
  for (const row of rows) {
    for (const id of [row.fromAccountId, row.toAccountId]) {
      if (id) uses.set(id, (uses.get(id) ?? 0) + 1)
    }
  }
  return accounts
    .map((account, index) => ({ account, index, used: uses.get(account.id) ?? 0 }))
    .sort((a, b) => b.used - a.used || a.index - b.index)
    .map(({ account }) => account)
}
