/**
 * The few Bot API calls the app makes, behind one function.
 *
 * Every call is best effort and bounded. A Telegram outage must never fail
 * the request that triggered it: the webhook would be redelivered and the
 * ingest endpoint would report rows as failed that were in fact saved.
 */

const TIMEOUT_MS = 8_000

export async function telegram<T = unknown>(method: string, body: Record<string, unknown>): Promise<T | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return null
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const json = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null
    if (!json?.ok) {
      // The description is Telegram's own text ("message is not modified"); it never carries the token.
      console.error(`[telegram] ${method} failed`, json?.description ?? response.status)
      return null
    }
    return json.result ?? null
  } catch (error) {
    console.error(`[telegram] ${method} unreachable`, error instanceof Error ? error.name : 'unknown')
    return null
  }
}

export interface ChatTarget {
  chat: string
  /** Forum topic, for a group with topics such as Ayam Pod HQ. */
  thread?: number
}

/**
 * Where questions go, from `TELEGRAM_ALLOWED_CHAT_IDS`. An entry is a chat id,
 * or `chat/topic` for a forum group: `-1006014851877/4` posts into topic 4.
 * Never derived from a request.
 */
export function chatTargets(): ChatTarget[] {
  return (process.env.TELEGRAM_ALLOWED_CHAT_IDS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [chat, thread] = entry.split('/')
      const topic = Number(thread)
      return thread && Number.isInteger(topic) && topic > 0 ? { chat: chat!, thread: topic } : { chat: chat! }
    })
}

/** Chat ids allowed to talk to the bot. */
export function allowedChats(): Set<string> {
  return new Set(chatTargets().map((t) => t.chat))
}

/** The `chat_id` and topic for a new message in this chat. */
export function inChat(chat: string): { chat_id: string; message_thread_id?: number } {
  const thread = chatTargets().find((t) => t.chat === chat)?.thread
  return thread ? { chat_id: chat, message_thread_id: thread } : { chat_id: chat }
}

/**
 * Who may press a button, from `TELEGRAM_ALLOWED_USER_IDS`. Empty means any
 * member of an allowed chat, which is right for a private chat with Farrez.
 * In a group it must be set: everyone in the group shares the chat id.
 */
export function userAllowed(userId: number | string | undefined): boolean {
  const allowed = (process.env.TELEGRAM_ALLOWED_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  if (allowed.length === 0) return true
  return userId !== undefined && allowed.includes(String(userId))
}
