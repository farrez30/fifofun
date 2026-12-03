import { NextResponse } from 'next/server'
import { tokenMatches, withinRateLimit } from '@/lib/agregat'

/**
 * The gate in front of the three Agent OS endpoints (ADR 0012), the same
 * shape as the income aggregate (ADR 0008):
 *
 *   1. A bearer token whose sha256 must equal INGEST_TOKEN_SHA256. Only the
 *      hash is in the environment, compared in constant time.
 *   2. The household is configuration (INGEST_HOUSEHOLD_ID), never read from
 *      the request, so a valid token cannot touch another household.
 *   3. A rate limit per caller, as a brake behind the token.
 */

const noStore = { 'cache-control': 'no-store' }

export function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore })
}

export function gate(request: Request): { householdId: string } | NextResponse {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!withinRateLimit(`ingest:${ip}`)) return reply({ error: 'too many requests' }, 429)
  if (!tokenMatches(request.headers.get('authorization'), process.env.INGEST_TOKEN_SHA256)) {
    return reply({ error: 'unauthorized' }, 401)
  }
  const householdId = process.env.INGEST_HOUSEHOLD_ID
  if (!householdId) {
    console.error('[ingest] INGEST_HOUSEHOLD_ID is not set')
    return reply({ error: 'not configured' }, 503)
  }
  return { householdId }
}
