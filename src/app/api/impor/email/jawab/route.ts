import { revalidateTag } from 'next/cache'
import { z } from 'zod'
import { asService } from '@/db/query'
import { txTag } from '@/lib/queries/tags'
import { answerPrompt, findTypedCategory, type Choice } from '@/lib/ingest/answer'
import { closeMessages, outcomeLine, refreshMessages } from '@/lib/ingest/ask'
import { gate, reply } from '@/lib/ingest/gate'

/**
 * An answer from Agent OS or Hermes (ADR 0012). The same lock as the bot's
 * buttons: if Telegram answered first, this one is told what was chosen.
 *
 * `category` (a typed name) is accepted so Hermes can pass on what the owner
 * said in words; it applies only when it names exactly one category, and
 * otherwise comes back with the candidates to ask about.
 */

const body = z.object({
  prompt_id: z.uuid(),
  category_id: z.uuid().optional(),
  category: z.string().trim().min(2).max(60).optional(),
  account_id: z.uuid().optional(),
  not_transfer: z.literal(true).optional(),
  skip: z.literal(true).optional(),
})

export async function POST(request: Request) {
  const gated = gate(request)
  if (!('householdId' in gated)) return gated
  const { householdId } = gated

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return reply({ error: 'body must be JSON' }, 400)
  }
  const parsed = body.safeParse(raw)
  if (!parsed.success) return reply({ error: 'expected prompt_id and one of category_id, category, account_id, not_transfer, skip' }, 400)
  const input = parsed.data

  try {
    let choice: Choice | null = null
    if (input.category_id) choice = { type: 'category', categoryId: input.category_id }
    else if (input.account_id) choice = { type: 'account', accountId: input.account_id }
    else if (input.not_transfer) choice = { type: 'spending' }
    else if (input.skip) choice = { type: 'skip' }
    else if (input.category) {
      const found = await findTypedCategory(asService, householdId, input.prompt_id, input.category)
      if (found.length !== 1) return reply({ status: 'ambiguous', options: found.slice(0, 8) }, 409)
      choice = { type: 'category', categoryId: found[0]!.id }
    }
    if (!choice) return reply({ error: 'nothing to answer with' }, 400)

    const result = await answerPrompt(asService, householdId, input.prompt_id, choice, 'agentos')
    if (result.status === 'applied' || result.status === 'skipped') {
      if (result.status === 'applied') revalidateTag(txTag(householdId), 'max')
      await closeMessages(asService, householdId, input.prompt_id, result.messages, outcomeLine(result, 'agentos'))
    } else if (result.status === 'reshaped') {
      await refreshMessages(asService, householdId, input.prompt_id, result.messages)
    }
    const status = result.status === 'missing' ? 404 : result.status === 'refused' ? 422 : 200
    return reply(result.status === 'applied' ? { status: result.status, label: result.label } : result, status)
  } catch (error) {
    console.error('[ingest] answer failed', error instanceof Error ? error.name : 'unknown')
    return reply({ error: 'failed' }, 500)
  }
}
