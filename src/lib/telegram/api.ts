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

/** Chat ids allowed to talk to the bot, from configuration. Never derived from a request. */
export function allowedChats(): Set<string> {
  return new Set(
    (process.env.TELEGRAM_ALLOWED_CHAT_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  )
}
