import type { DetailSource } from './contract'

/**
 * Pairing an emailed transaction with the statement row that reports the same
 * movement, and a receipt with the row it describes.
 *
 * The bank reference cannot do this. Measured on 4 Dec 2026 against the owner's
 * own data, the No. Referensi in 229 Livin' emails never once appeared in the
 * statement (0 of 229), while 182 paired on account, amount and time with the
 * two timestamps usually 2 to 3 minutes apart and once 55 minutes apart. So the
 * pair is made on those three, inside a window wide enough for the slowest
 * observed drift, and only when it is unambiguous both ways: one candidate for
 * the email and that candidate claimed by no other email. Anything less clear
 * is left for a person (ADR 0012).
 */

export const TWIN_WINDOW_MS = 90 * 60 * 1000

/**
 * How far a receipt may sit from the payment it describes.
 *
 * A Flip receipt or a PLN token arrives within minutes of the bank debit; an
 * e-receipt is printed when the meal is closed, which can be an hour or two
 * after paying; a Shopee "shipped" email carries the order time, and the order
 * can be paid well after it is placed.
 */
export const DETAIL_WINDOW_MS: Record<DetailSource, number> = {
  flip: 3 * 60 * 60 * 1000,
  pln: 3 * 60 * 60 * 1000,
  esb: 6 * 60 * 60 * 1000,
  shopee: 48 * 60 * 60 * 1000,
}

export interface Timed {
  id: string
  occurredAt: Date
  amount: bigint
}

export type TwinResult = { kind: 'one'; id: string } | { kind: 'none' } | { kind: 'many'; ids: string[] }

/** Candidates for one target: same amount, inside the window. Account filtering is the query's job. */
export function candidatesFor<T extends Timed>(target: Timed, pool: T[], windowMs: number): T[] {
  return pool.filter(
    (row) =>
      row.id !== target.id &&
      row.amount === target.amount &&
      Math.abs(row.occurredAt.getTime() - target.occurredAt.getTime()) <= windowMs,
  )
}

export function twinOf(target: Timed, pool: Timed[], windowMs = TWIN_WINDOW_MS): TwinResult {
  const found = candidatesFor(target, pool, windowMs)
  if (found.length === 0) return { kind: 'none' }
  if (found.length === 1) return { kind: 'one', id: found[0]!.id }
  return { kind: 'many', ids: found.map((row) => row.id) }
}

/**
 * Pairs left rows with right rows where each side has exactly one candidate on
 * the other. Two Rp10.000 parking payments half an hour apart give each email
 * two statement candidates and each statement row two email candidates; none
 * of the four is paired, and all four go to review rather than being guessed.
 */
export function pairUnique<L extends Timed, R extends Timed>(
  lefts: L[],
  rights: R[],
  windowMs = TWIN_WINDOW_MS,
): { pairs: { left: L; right: R }[]; ambiguous: L[] } {
  const pairs: { left: L; right: R }[] = []
  const ambiguous: L[] = []
  for (const left of lefts) {
    const mine = candidatesFor(left, rights, windowMs)
    if (mine.length === 0) continue
    if (mine.length > 1) {
      ambiguous.push(left)
      continue
    }
    const right = mine[0]!
    const theirs = candidatesFor(right, lefts, windowMs)
    if (theirs.length === 1) pairs.push({ left, right })
    else ambiguous.push(left)
  }
  return { pairs, ambiguous }
}

/*
  The other side of a transfer, by name. Agent OS strips every number from the
  email, so a top-up says "GoPay" or "Mandiri e-money" and an own-account
  transfer says the bank's name. The import key is what the household's
  accounts are found by everywhere else (statement import, Telegram), so a hint
  resolves to a key first and only falls back to the account's own name.
*/
const WALLET_KEYS: [RegExp, string][] = [
  [/\bgo-?pay\b|\bgojek\b/, 'gopay'],
  [/\bdana\b/, 'dana'],
  [/\bovo\b/, 'ovo'],
  [/\bshopee\s*pay\b|\bspay\b/, 'shopeepay'],
  [/\blink\s*aja\b/, 'linkaja'],
  [/e-?money|\bflazz\b|\bbrizzi\b|\btapcash\b|\bjakcard\b/, 'emoney'],
]

export interface NamedAccount {
  id: string
  key: string | null
  name: string
}

export function accountForHint(hint: string | undefined, accounts: NamedAccount[], exclude?: string): string | null {
  const text = (hint ?? '').toLowerCase().trim()
  if (text === '') return null
  const live = accounts.filter((account) => account.id !== exclude)

  const key = WALLET_KEYS.find(([pattern]) => pattern.test(text))?.[1]
  if (key) return live.find((account) => account.key === key)?.id ?? null

  // "Bank Jago" against an account called "Bank Jago"; "blu" against "blu (BCA Digital)".
  const words = text.replace(/\bbank\b|\bpt\b|\btbk\b|\(persero\)/g, ' ').split(/\s+/).filter((w) => w.length >= 3)
  if (words.length === 0) return null
  const hits = live.filter((account) => {
    const name = account.name.toLowerCase()
    return words.every((word) => name.includes(word))
  })
  return hits.length === 1 ? hits[0]!.id : null
}

/*
  An own-account transfer from Livin' arrives with no hint: the recipient is the
  owner's own name, and only the payer's note says which bank ("trf ke bca").
  The "ke" is required, so "dari bca" or "kartu kredit bca" resolve to nothing
  and get asked. Only for items the sender already marked as own-account.
*/
const TO_BCA = /\bke\s+(?:(?:rek\.?|rekening|bank)\s+)?bca\b(?!\s+(?:digital|syariah|finance))/i

export function accountForNote(note: string, accounts: NamedAccount[], exclude?: string): string | null {
  if (!TO_BCA.test(note)) return null
  return accounts.find((account) => account.key === 'bca' && account.id !== exclude)?.id ?? null
}
