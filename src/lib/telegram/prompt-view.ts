import { formatJakarta } from '@/lib/datetime'
import { formatIdr } from '@/lib/money'

/**
 * How a question about a pushed row looks in Telegram, without sending
 * anything. Pure, so the whole keyboard can be asserted in a unit test.
 *
 * Telegram caps `callback_data` at 64 bytes. A uuid is 36 characters and an
 * answer needs two of them (prompt and category), so ids travel as 22
 * character base64url instead: `c:<prompt>:<category>` is 47 bytes.
 */

export function packId(uuid: string): string {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex').toString('base64url')
}

export function unpackId(packed: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(packed)) return null
  const hex = Buffer.from(packed, 'base64url').toString('hex')
  if (hex.length !== 32) return null
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export type Callback =
  | { action: 'category'; prompt: string; target: string }
  | { action: 'account'; prompt: string; target: string }
  | { action: 'more'; prompt: string; page: number }
  | { action: 'type'; prompt: string }
  | { action: 'spending'; prompt: string }
  | { action: 'skip'; prompt: string }
  | { action: 'rule'; prompt: string }

const TWO_IDS = /^([ca]):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{22})$/
const ONE_ID = /^([tsxr]):([A-Za-z0-9_-]{22})$/
const PAGED = /^m:([A-Za-z0-9_-]{22}):(\d{1,2})$/

export function parseCallback(data: string | undefined): Callback | null {
  if (!data) return null
  let m = TWO_IDS.exec(data)
  if (m) {
    const prompt = unpackId(m[2]!)
    const target = unpackId(m[3]!)
    if (!prompt || !target) return null
    return { action: m[1] === 'c' ? 'category' : 'account', prompt, target }
  }
  m = PAGED.exec(data)
  if (m) {
    const prompt = unpackId(m[1]!)
    return prompt ? { action: 'more', prompt, page: Number(m[2]) } : null
  }
  m = ONE_ID.exec(data)
  if (m) {
    const prompt = unpackId(m[2]!)
    if (!prompt) return null
    const action = ({ t: 'type', s: 'skip', x: 'spending', r: 'rule' } as const)[m[1] as 't' | 's' | 'x' | 'r']
    return { action, prompt }
  }
  return null
}

export interface Button {
  text: string
  callback_data: string
}

export type Keyboard = Button[][]

export interface PromptView {
  promptId: string
  kind: 'category' | 'account'
  amount: bigint
  direction: 'in' | 'out'
  accountName: string
  description: string
  note: string | null
  occurredAt: Date
  details: { title: string; body: string | null }[]
  /** Best guesses first; the first is the importer's own when it had one. */
  options: { id: string; name: string }[]
}

/** Telegram's HTML mode rejects the whole message on a stray <, > or &. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function promptText(view: PromptView): string {
  const flow = view.direction === 'in' ? `masuk ke ${view.accountName}` : `keluar dari ${view.accountName}`
  const lines = [
    `<b>${formatIdr(view.amount)}</b> ${escapeHtml(flow)}`,
    escapeHtml(view.description),
  ]
  if (view.note && view.note !== view.description) lines.push(`Catatan: ${escapeHtml(view.note)}`)
  for (const detail of view.details) {
    lines.push(`Rincian: ${escapeHtml(detail.title)}${detail.body ? `, ${escapeHtml(detail.body)}` : ''}`)
  }
  lines.push(`${formatJakarta(view.occurredAt, 'date')}, pukul ${formatJakarta(view.occurredAt, 'iso-time')}`)
  lines.push('')
  lines.push(view.kind === 'account' ? 'Uangnya pindah ke akun mana?' : 'Masuk kategori apa?')
  return lines.join('\n')
}

function rows<T>(items: T[], perRow: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += perRow) out.push(items.slice(i, i + perRow))
  return out
}

export function promptKeyboard(view: PromptView): Keyboard {
  const p = packId(view.promptId)
  if (view.kind === 'account') {
    return [
      ...rows(
        view.options.map((o) => ({ text: o.name, callback_data: `a:${p}:${packId(o.id)}` })),
        2,
      ),
      [{ text: 'Bukan pindah akun', callback_data: `x:${p}` }],
      [{ text: 'Nanti di aplikasi', callback_data: `s:${p}` }],
    ]
  }
  return [
    ...rows(
      view.options.map((o) => ({ text: o.name, callback_data: `c:${p}:${packId(o.id)}` })),
      2,
    ),
    [
      { text: 'Kategori lain', callback_data: `m:${p}:0` },
      { text: 'Ketik sendiri', callback_data: `t:${p}` },
    ],
    [{ text: 'Nanti di aplikasi', callback_data: `s:${p}` }],
  ]
}

export const PAGE_SIZE = 8

/** One page of every category, for "Kategori lain". */
export function pageKeyboard(promptId: string, options: { id: string; name: string }[], page: number): Keyboard {
  const p = packId(promptId)
  const last = Math.max(0, Math.ceil(options.length / PAGE_SIZE) - 1)
  const at = Math.min(Math.max(0, page), last)
  const slice = options.slice(at * PAGE_SIZE, at * PAGE_SIZE + PAGE_SIZE)
  const nav: Button[] = []
  if (at > 0) nav.push({ text: 'Sebelumnya', callback_data: `m:${p}:${at - 1}` })
  if (at < last) nav.push({ text: 'Berikutnya', callback_data: `m:${p}:${at + 1}` })
  return [
    ...rows(
      slice.map((o) => ({ text: o.name, callback_data: `c:${p}:${packId(o.id)}` })),
      2,
    ),
    ...(nav.length ? [nav] : []),
    [
      { text: 'Ketik sendiri', callback_data: `t:${p}` },
      { text: 'Nanti di aplikasi', callback_data: `s:${p}` },
    ],
  ]
}

/** After a choice: what was chosen, and the one follow-up that makes it stick. */
export function answeredKeyboard(promptId: string, offerRule: boolean): Keyboard | undefined {
  if (!offerRule) return undefined
  return [[{ text: 'Ingat untuk transaksi serupa', callback_data: `r:${packId(promptId)}` }]]
}
