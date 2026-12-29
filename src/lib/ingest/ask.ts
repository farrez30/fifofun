import { sql, type Scope } from '@/db/query'
import { directionOf } from '@/lib/ledger/direction'
import type { CashflowType } from '@/lib/ledger/types'
import { chatTargets, inChat, telegram } from '@/lib/telegram/api'
import {
  answeredKeyboard,
  escapeHtml,
  pageKeyboard,
  promptKeyboard,
  promptText,
  type Keyboard,
  type PromptView,
} from '@/lib/telegram/prompt-view'
import {
  categoryOptions,
  rememberMessage,
  suggestedCategories,
  type AnswerResult,
  type PromptMessage,
  type Via,
} from './answer'

const VIA: Record<Via, string> = { telegram: 'Telegram', agentos: 'Agent OS', app: 'aplikasi' }

/** The last line a closed question shows. */
export function outcomeLine(result: AnswerResult, via: Via): string {
  if (result.status === 'applied') return via === 'telegram' ? `Tercatat: ${result.label}.` : `Tercatat: ${result.label}, dijawab lewat ${VIA[via]}.`
  if (result.status === 'skipped') return 'Dilewati. Isi kategorinya nanti di Tinjau.'
  if (result.status === 'already') return `Sudah dijawab: ${result.label}.`
  return 'Pertanyaan ini sudah tidak berlaku.'
}

/**
 * Putting questions in front of people and taking them away again (ADR 0012).
 *
 * The database decides; Telegram only shows. Every message a question appears
 * in is recorded on the prompt, so whichever channel answers, every copy is
 * edited to say what was chosen and loses its buttons, and nobody taps a stale
 * keyboard into an answer that has already been given.
 */

export async function loadView(db: Scope, householdId: string, promptId: string): Promise<PromptView | null> {
  const row = await db.maybeOne<{
    kind: 'category' | 'account'
    amount: string
    cashflow: CashflowType
    account_name: string | null
    description: string
    note: string | null
    occurred_at: string
    transaction_id: string
    from_account_id: string | null
  }>(sql`
    SELECT p.kind, t.amount::text AS amount, t.cashflow, a.name AS account_name, t.description,
           t.note, t.occurred_at, t.id AS transaction_id, t.from_account_id
    FROM public.category_prompts p
    JOIN public.transactions e ON e.id = p.transaction_id
    JOIN public.transactions t ON t.id = CASE WHEN e.deleted_at IS NOT NULL THEN e.duplicate_of ELSE e.id END
    LEFT JOIN public.accounts a ON a.id = coalesce(t.from_account_id, t.to_account_id)
    WHERE p.id = ${promptId} AND p.household_id = ${householdId}`)
  if (!row) return null

  const details = await db.rows<{ title: string; body: string | null }>(sql`
    SELECT title, body FROM public.transaction_details
    WHERE transaction_id = ${row.transaction_id} ORDER BY occurred_at`)

  let options: { id: string; name: string }[]
  if (row.kind === 'account') {
    options = await db.rows<{ id: string; name: string }>(sql`
      SELECT a.id, a.name FROM public.accounts a
      WHERE a.household_id = ${householdId} AND a.archived_at IS NULL
        AND a.id IS DISTINCT FROM ${row.from_account_id}
      ORDER BY (a.kind = 'bank') DESC,
               (SELECT count(*) FROM public.transactions u
                WHERE u.to_account_id = a.id AND u.deleted_at IS NULL) DESC, a.name
      LIMIT 98`) // Telegram takes 100 buttons; two are the ways out below the accounts.
  } else {
    options = await suggestedCategories(db, householdId, promptId)
  }

  return {
    promptId,
    kind: row.kind,
    amount: BigInt(row.amount),
    direction: directionOf(row.cashflow) === 'in' ? 'in' : 'out',
    accountName: row.account_name ?? 'akun',
    description: row.description,
    note: row.note,
    occurredAt: new Date(row.occurred_at),
    details,
    options,
  }
}

/** Sends each new question to every allowed chat. Returns how many messages went out. */
export async function sendPrompts(db: Scope, householdId: string, promptIds: string[]): Promise<number> {
  const chats = chatTargets()
  if (chats.length === 0 || !process.env.TELEGRAM_BOT_TOKEN) return 0
  let sent = 0
  for (const promptId of promptIds) {
    const view = await loadView(db, householdId, promptId)
    if (!view) continue
    for (const { chat } of chats) {
      const message = await telegram<{ message_id: number }>('sendMessage', {
        ...inChat(chat),
        text: promptText(view),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: promptKeyboard(view) },
      })
      if (!message) continue
      await rememberMessage(db, promptId, { chat, message: message.message_id })
      sent++
    }
  }
  return sent
}

async function edit(message: PromptMessage, text: string, keyboard?: Keyboard): Promise<void> {
  await telegram('editMessageText', {
    chat_id: message.chat,
    message_id: message.message,
    text,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: keyboard ?? [] },
  })
}

/**
 * Closes every copy of a question. The copy in the chat that answered keeps
 * one button, to make the answer a rule; the others just show the outcome.
 */
export async function closeMessages(
  db: Scope,
  householdId: string,
  promptId: string,
  messages: PromptMessage[],
  outcome: string,
  answeredIn?: PromptMessage,
  offerRule = false,
): Promise<void> {
  const view = await loadView(db, householdId, promptId)
  if (!view) return
  const body = promptText(view).split('\n\n')[0]
  const text = `${body}\n\n${escapeHtml(outcome)}`
  for (const message of messages) {
    const here = answeredIn && message.chat === answeredIn.chat && message.message === answeredIn.message
    await edit(message, text, here ? answeredKeyboard(promptId, offerRule) : undefined)
  }
}

/** Re-renders every copy with fresh buttons, after a question changed shape. */
export async function refreshMessages(db: Scope, householdId: string, promptId: string, messages: PromptMessage[]): Promise<void> {
  const view = await loadView(db, householdId, promptId)
  if (!view) return
  for (const message of messages) await edit(message, promptText(view), promptKeyboard(view))
}

/** Swaps one copy's buttons for a page of every category. */
export async function showPage(db: Scope, householdId: string, promptId: string, message: PromptMessage, page: number): Promise<void> {
  const options = await categoryOptions(db, householdId, promptId)
  await telegram('editMessageReplyMarkup', {
    chat_id: message.chat,
    message_id: message.message,
    reply_markup: { inline_keyboard: pageKeyboard(promptId, options, page) },
  })
}
