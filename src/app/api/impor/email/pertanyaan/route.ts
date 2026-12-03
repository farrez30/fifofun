import { asService, sql } from '@/db/query'
import { loadView } from '@/lib/ingest/ask'
import { gate, reply } from '@/lib/ingest/gate'

/**
 * Open questions, for Agent OS to show and Hermes to answer (ADR 0012).
 *
 * The same token as the ingest endpoint. What leaves is what the bot already
 * shows in chat: amount, account name, description, the payer's note and the
 * suggested categories. Never account numbers, which the ledger does not hold
 * for these rows anyway.
 */

export async function GET(request: Request) {
  const gated = gate(request)
  if (!('householdId' in gated)) return gated
  const { householdId } = gated

  try {
    const open = await asService.rows<{ id: string }>(sql`
      SELECT id FROM public.category_prompts
      WHERE household_id = ${householdId} AND status = 'open'
      ORDER BY created_at DESC LIMIT 50`)
    const questions = []
    for (const { id } of open) {
      const view = await loadView(asService, householdId, id)
      if (!view) continue
      questions.push({
        id,
        kind: view.kind,
        amount: (view.amount / 100n).toString(),
        direction: view.direction,
        account: view.accountName,
        description: view.description,
        note: view.note,
        occurred_at: view.occurredAt.toISOString(),
        details: view.details,
        options: view.options,
      })
    }
    return reply({ questions })
  } catch (error) {
    console.error('[ingest] questions failed', error instanceof Error ? error.name : 'unknown')
    return reply({ error: 'failed' }, 500)
  }
}
