import { timingSafeEqual } from 'node:crypto'
import { revalidateTag } from 'next/cache'
import { NextResponse } from 'next/server'
import { asService, sql } from '@/db/query'
import { txTag } from '@/lib/queries/tags'
import { formatIdr } from '@/lib/money'
import { isFailure, parseQuickEntry } from '@/lib/telegram/parse'
import { CASHFLOW_TYPES } from '@/lib/ledger/types'
import { allowedChats, userAllowed } from '@/lib/telegram/api'
import { handleCallback, handleTypedAnswer, type CallbackQuery } from '@/lib/telegram/answers'

/**
 * Telegram webhook.
 *
 * This is the only endpoint in the app that writes to the ledger without a
 * signed-in user, so every gate has to be here rather than assumed elsewhere.
 * Three of them, in order:
 *
 *   1. The secret token Telegram echoes back on every delivery. Compared in
 *      constant time, because a byte-by-byte comparison leaks the prefix.
 *   2. An explicit allowlist of chat ids, and of user ids when the chat is a
 *      group (everyone in a group shares its chat id). Knowing the bot's
 *      username is enough to message it, so authentication of the *sender*
 *      cannot come from Telegram alone.
 *   3. A rate limit, so a leaked token cannot be used to fill the ledger.
 *
 * Writes here run as the database owner (`asService`) and therefore bypass row
 * level security, which is exactly why the chat-to-household binding is
 * configuration rather than anything derived from the request, and why every
 * statement below names that household itself.
 */

/*
  No `runtime` export: Cache Components refuses the segment config, and the
  Node runtime this route needs (node:crypto above) is the default anyway.
*/

interface TelegramUpdate {
  callback_query?: CallbackQuery
  message?: {
    message_id: number
    date: number
    chat: { id: number }
    from?: { id: number }
    text?: string
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  // timingSafeEqual throws on a length mismatch, which would itself leak the
  // length, so the lengths are compared first and the result folded in.
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/*
  A sliding window held in memory.

  It resets whenever the serverless instance is recycled, so it is a brake
  rather than a guarantee. That is the right trade here: the real gate is the
  allowlist, and this exists so a mistake behind it cannot run away.
*/
const RATE_LIMIT = { messages: 20, windowMs: 60_000 }
const seen = new Map<string, number[]>()

function withinRateLimit(chatId: string): boolean {
  const now = Date.now()
  const recent = (seen.get(chatId) ?? []).filter((at) => now - at < RATE_LIMIT.windowMs)
  if (recent.length >= RATE_LIMIT.messages) return false

  recent.push(now)
  seen.set(chatId, recent)
  return true
}

/*
  Telegram's HTML mode requires <, > and & to be escaped in anything that is not
  markup, and rejects the whole message with a 400 when they are not.

  The cost of skipping this is not a stray tag. A rejected reply is silent, the
  entry is already saved by then, and the person sees nothing come back and
  sends the same thing again. That message carries a new id, so the dedupe key
  differs and the second attempt is recorded as a second transaction.
*/
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

async function reply(chatId: number, text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return

  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  }).catch(() => {
    // A failed reply must not fail the webhook: Telegram would redeliver the
    // update and the entry would be recorded twice.
  })
}

export async function POST(request: Request) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!expected) {
    // Refuse to run unconfigured rather than accepting anything that arrives.
    return NextResponse.json({ error: 'not configured' }, { status: 503 })
  }

  const presented = request.headers.get('x-telegram-bot-api-secret-token') ?? ''
  if (!constantTimeEquals(presented, expected)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  let update: TelegramUpdate
  try {
    update = (await request.json()) as TelegramUpdate
  } catch {
    return NextResponse.json({ ok: true })
  }

  /*
    A tapped button (ADR 0012). The same allowlist and rate limit as a typed
    message: the chat the button sits in decides, never anything in the data.
  */
  const callback = update.callback_query
  if (callback?.message) {
    const callbackChat = String(callback.message.chat.id)
    if (!allowedChats().has(callbackChat) || !userAllowed(callback.from?.id) || !withinRateLimit(callbackChat)) {
      return NextResponse.json({ ok: true })
    }
    const householdId = process.env.TELEGRAM_HOUSEHOLD_ID
    if (householdId) await handleCallback(householdId, callback).catch((error) => {
      console.error('[telegram] callback failed', error instanceof Error ? error.name : 'unknown')
    })
    return NextResponse.json({ ok: true })
  }

  const message = update.message
  if (!message?.text) return NextResponse.json({ ok: true })

  const chatId = String(message.chat.id)

  /*
    An unknown chat gets silence, not an error.

    Telegram redelivers on any non-2xx, so replying with a failure would turn a
    stranger's message into a retry loop. Saying nothing also avoids confirming
    that the bot is live and connected to anything.
  */
  if (!allowedChats().has(chatId) || !userAllowed(message.from?.id)) return NextResponse.json({ ok: true })

  if (!withinRateLimit(chatId)) {
    await reply(message.chat.id, 'Terlalu banyak pesan dalam semenit. Coba lagi sebentar lagi.')
    return NextResponse.json({ ok: true })
  }

  const text = message.text.trim()

  if (text === '/start' || text === '/help') {
    await reply(
      message.chat.id,
      [
        '<b>Catat transaksi tunai</b>',
        '',
        'Tulis nominal lalu keterangannya:',
        '<code>50rb makan siang</code>',
        '<code>12.500 parkir</code>',
        '<code>+9jt gaji</code>',
        '<code>nabung 1jt</code>',
        '',
        'Awalan <code>+</code> berarti pemasukan. Pengali yang dikenali: rb, k, jt, juta, m, miliar.',
        '',
        'Kanal ini untuk uang tunai, yang tidak pernah terlihat oleh mutasi bank.',
      ].join('\n'),
    )
    return NextResponse.json({ ok: true })
  }

  const parsed = parseQuickEntry(text)

  /*
    After "Ketik sendiri", the next text that is not itself a cash entry is
    the category name. A cash entry ("20rb parkir") is still recorded as one,
    so typing a payment while a question waits never loses the payment.
  */
  if (isFailure(parsed) && process.env.TELEGRAM_HOUSEHOLD_ID) {
    const handled = await handleTypedAnswer(process.env.TELEGRAM_HOUSEHOLD_ID, chatId, text).catch(() => false)
    if (handled) return NextResponse.json({ ok: true })
  }

  if (isFailure(parsed)) {
    await reply(message.chat.id, parsed.help)
    return NextResponse.json({ ok: true })
  }

  const householdId = process.env.TELEGRAM_HOUSEHOLD_ID

  if (!householdId) {
    await reply(message.chat.id, 'Bot belum terhubung ke rumah tangga mana pun.')
    return NextResponse.json({ ok: true })
  }

  const cashflow = CASHFLOW_TYPES.includes(parsed.cashflow) ? parsed.cashflow : 'spending'

  // The Telegram message id is unique per chat and never reused, so replaying
  // an update, which Telegram does whenever a delivery is not acknowledged,
  // cannot create a second row.
  const dedupeKey = `telegram:${chatId}:${message.message_id}`

  /*
    The cash account is found by its import key rather than by being called
    Cash. A household is free to rename it, and a bot that matched on the name
    would quietly start filing every message against no account at all: the
    row would still save, with both sides null, and the balance it was meant
    to move would never move.
  */
  let cashAccount: { id: string } | null
  try {
    cashAccount = await asService.maybeOne<{ id: string }>(sql`
      SELECT id FROM public.accounts
      WHERE household_id = ${householdId} AND key = 'cash' AND archived_at IS NULL`)
  } catch (error) {
    // Answered, not thrown: a 500 makes Telegram redeliver the same update.
    console.error('[telegram] akun cash gagal dibaca', error)
    await reply(message.chat.id, 'Gagal menyimpan. Coba lagi.')
    return NextResponse.json({ ok: true })
  }

  if (!cashAccount) {
    await reply(
      message.chat.id,
      'Belum ada akun dengan kunci impor cash. Atur dulu di Pengaturan, lalu kirim lagi.',
    )
    return NextResponse.json({ ok: true })
  }

  const isIncoming = cashflow === 'income' || cashflow === 'from_asset'

  try {
    // A chat message is one person's shorthand, so the category is a guess
    // (needs_review) until somebody confirms it in the app. A replayed update
    // hits the dedupe key and writes nothing.
    await asService.rows(sql`
      INSERT INTO public.transactions (
        household_id, occurred_at, description, amount, cashflow, from_account_id, to_account_id,
        source, dedupe_key, note, needs_review, raw_description
      ) VALUES (
        ${householdId}, ${new Date(message.date * 1000).toISOString()},
        ${parsed.note || 'Catatan dari Telegram'}, ${parsed.amount.toString()}, ${cashflow},
        ${isIncoming ? null : cashAccount.id}, ${isIncoming ? cashAccount.id : null},
        'telegram', ${dedupeKey}, ${parsed.note || null}, true, ${text}
      )
      ON CONFLICT (household_id, dedupe_key) DO NOTHING`)
  } catch (error) {
    console.error('[telegram] transaksi gagal disimpan', error)
    await reply(message.chat.id, 'Gagal menyimpan. Coba lagi.')
    return NextResponse.json({ ok: true })
  }

  /*
    `revalidateTag`, not `updateTag`: that one is Server-Action-only and
    throws here. The difference a reader can notice: a browser already open
    on the app keeps its private-cache entries for up to their stale window
    (30 seconds) before the bot's row appears on a navigation. Before tags
    the equivalent bound was "until the next full navigation", so this is
    not a regression, just a number.
  */
  revalidateTag(txTag(householdId), 'max')

  const direction = isIncoming ? 'Masuk' : 'Keluar'
  await reply(
    message.chat.id,
    `${direction} <b>${formatIdr(parsed.amount)}</b>${parsed.note ? `, ${escapeHtml(parsed.note)}` : ''}\nTercatat, menunggu kategori dipastikan di aplikasi.`,
  )

  return NextResponse.json({ ok: true })
}
