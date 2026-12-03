import { revalidateTag } from 'next/cache'
import { asService } from '@/db/query'
import { txTag } from '@/lib/queries/tags'
import {
  answerPrompt,
  awaitText,
  findTypedCategory,
  ruleFromPrompt,
  waitingPrompt,
  type AnswerResult,
  type Choice,
  type PromptMessage,
} from '@/lib/ingest/answer'
import { closeMessages, outcomeLine, refreshMessages, showPage } from '@/lib/ingest/ask'
import { telegram } from './api'
import { escapeHtml, packId, parseCallback } from './prompt-view'

/**
 * The bot's half of answering a question (ADR 0012): buttons and typed
 * category names. The webhook has already checked the secret, the chat and the
 * rate limit before anything here runs.
 */

export interface CallbackQuery {
  id: string
  data?: string
  message?: { message_id: number; chat: { id: number } }
}

/** Telegram keeps a spinner on the button until this is called, so it always is. */
async function toast(callbackId: string, text?: string): Promise<void> {
  await telegram('answerCallbackQuery', { callback_query_id: callbackId, ...(text ? { text } : {}) })
}

async function settle(householdId: string, promptId: string, result: AnswerResult, here: PromptMessage, offerRule: boolean) {
  if (result.status === 'applied' || result.status === 'skipped') {
    if (result.status === 'applied') revalidateTag(txTag(householdId), 'max')
    await closeMessages(asService, householdId, promptId, result.messages, outcomeLine(result, 'telegram'), here, offerRule)
  } else if (result.status === 'reshaped') {
    await refreshMessages(asService, householdId, promptId, result.messages)
  } else if ((result.status === 'already' || result.status === 'missing') && here.message > 0) {
    await closeMessages(asService, householdId, promptId, [here], outcomeLine(result, 'telegram'))
  }
}

export async function handleCallback(householdId: string, query: CallbackQuery): Promise<void> {
  const parsed = parseCallback(query.data)
  const message = query.message
  if (!parsed || !message) return toast(query.id)
  const here: PromptMessage = { chat: String(message.chat.id), message: message.message_id }

  try {
    if (parsed.action === 'more') {
      await showPage(asService, householdId, parsed.prompt, here, parsed.page)
      return toast(query.id)
    }
    if (parsed.action === 'type') {
      const ok = await awaitText(asService, householdId, parsed.prompt, here.chat)
      await toast(query.id)
      if (ok) {
        await telegram('sendMessage', {
          chat_id: here.chat,
          text: 'Ketik nama kategorinya, misalnya <code>makan</code>.',
          parse_mode: 'HTML',
          reply_to_message_id: here.message,
        })
      }
      return
    }
    if (parsed.action === 'rule') {
      const made = await ruleFromPrompt(asService, householdId, parsed.prompt)
      await toast(query.id, made ? 'Aturan disimpan' : 'Tidak bisa dijadikan aturan')
      if (made) {
        await telegram('editMessageReplyMarkup', {
          chat_id: here.chat,
          message_id: here.message,
          reply_markup: { inline_keyboard: [] },
        })
        await telegram('sendMessage', { chat_id: here.chat, text: `Mulai sekarang, ${escapeHtml(made)}.`, parse_mode: 'HTML' })
      }
      return
    }

    const choice: Choice =
      parsed.action === 'category'
        ? { type: 'category', categoryId: parsed.target }
        : parsed.action === 'account'
          ? { type: 'account', accountId: parsed.target }
          : parsed.action === 'spending'
            ? { type: 'spending' }
            : { type: 'skip' }
    const result = await answerPrompt(asService, householdId, parsed.prompt, choice, 'telegram')
    await toast(query.id, result.status === 'refused' ? result.message.slice(0, 190) : undefined)
    await settle(householdId, parsed.prompt, result, here, result.status === 'applied' && parsed.action === 'category')
  } catch (error) {
    await toast(query.id, 'Gagal menyimpan. Coba lagi.')
    throw error
  }
}

/**
 * Text sent after "Ketik sendiri". Returns false when no question is waiting
 * in this chat, so the webhook can treat the text as it always has.
 */
export async function handleTypedAnswer(householdId: string, chat: string, text: string): Promise<boolean> {
  const promptId = await waitingPrompt(asService, householdId, chat)
  if (!promptId) return false

  const found = await findTypedCategory(asService, householdId, promptId, text)
  if (found.length === 1) {
    const result = await answerPrompt(asService, householdId, promptId, { type: 'category', categoryId: found[0]!.id }, 'telegram')
    await settle(householdId, promptId, result, { chat, message: 0 }, false)
    await telegram('sendMessage', { chat_id: chat, text: escapeHtml(outcomeLine(result, 'telegram')), parse_mode: 'HTML' })
    return true
  }

  const p = packId(promptId)
  const options = found.slice(0, 8)
  await telegram('sendMessage', {
    chat_id: chat,
    text: options.length
      ? `Ada ${found.length} kategori yang cocok dengan "${escapeHtml(text)}". Pilih satu:`
      : `Tidak ada kategori bernama "${escapeHtml(text)}". Ketik lagi, atau pilih dari daftar.`,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: options.length
        ? options.map((o) => [{ text: o.name, callback_data: `c:${p}:${packId(o.id)}` }])
        : [[{ text: 'Lihat semua kategori', callback_data: `m:${p}:0` }]],
    },
  })
  return true
}
