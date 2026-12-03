import { revalidateTag } from 'next/cache'
import { asService } from '@/db/query'
import { txTag } from '@/lib/queries/tags'
import { sendPrompts } from '@/lib/ingest/ask'
import { ingestPayload, parseItems } from '@/lib/ingest/contract'
import { gate, reply } from '@/lib/ingest/gate'
import { ingest } from '@/lib/ingest/write'

/**
 * Bank and receipt emails pushed by Agent OS (ADR 0012).
 *
 * Runs without a signed-in user and as the database owner, so the gate in
 * `lib/ingest/gate` is the whole of its security. The answer lists one outcome
 * per item, which is what Agent OS keeps to know what it no longer needs to
 * resend.
 */

export async function POST(request: Request) {
  const gated = gate(request)
  if (!('householdId' in gated)) return gated
  const { householdId } = gated

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return reply({ error: 'body must be JSON' }, 400)
  }
  const payload = ingestPayload.safeParse(body)
  if (!payload.success) return reply({ error: 'expected { items: [...] } with 1 to 500 items' }, 400)

  const { items, rejected } = parseItems(payload.data.items)

  let result
  try {
    result = await ingest(asService, householdId, items)
  } catch (error) {
    console.error('[ingest] batch failed', error instanceof Error ? error.name : 'unknown')
    return reply({ error: 'failed' }, 500)
  }

  if (result.outcomes.some((o) => o.result === 'inserted' || o.result === 'merged' || o.result === 'attached')) {
    revalidateTag(txTag(householdId), 'max')
  }

  // After the writes, not inside them: a slow Telegram must not hold rows back.
  const asked = await sendPrompts(asService, householdId, result.promptIds).catch(() => 0)

  return reply({
    outcomes: [
      ...result.outcomes,
      ...rejected.map((r) => ({ index: r.index, result: 'rejected' as const, reason: r.reason })),
    ].sort((a, b) => a.index - b.index),
    prompts: result.promptIds.length,
    asked,
  })
}
