import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createScopeStub } from '@/test/scope-stub'
import { resetRateLimit } from '@/lib/agregat'

/**
 * The gates of the three Agent OS endpoints (ADR 0012). The bookkeeping is
 * proven against a real database in lib/ingest/ingest.db.test.ts; here the
 * only question is whether anything without the token, or aimed at another
 * household, reaches the database at all.
 */

const TOKEN = 'token-uji-ingest_0123456789abcdef'
const HASH = createHash('sha256').update(TOKEN).digest('hex')
const HOUSEHOLD = '11111111-2222-3333-4444-555555555555'

const stub = createScopeStub(null)
vi.mock('@/db/client', () => ({ db: {} }))
vi.mock('@/db/query', async (importActual) => ({
  ...(await importActual<typeof import('@/db/query')>()),
  asService: stub.scope,
}))
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }))

const { POST: ingestPost } = await import('./route')
const { GET: questionsGet } = await import('./pertanyaan/route')
const { POST: answerPost } = await import('./jawab/route')

let ip = 0
function request(path: string, body?: unknown, token: string | null = TOKEN, address?: string): Request {
  return new Request(`https://example.test/api/impor/email${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-forwarded-for': address ?? `10.0.1.${++ip % 250}`,
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const ITEM = { source: 'mandiri', ref: 'MDR-000123', ts: Date.UTC(2026, 10, 27), kind: 'expense', amount: 1000 }

beforeEach(() => {
  stub.reset()
  resetRateLimit()
  vi.stubEnv('INGEST_TOKEN_SHA256', HASH)
  vi.stubEnv('INGEST_HOUSEHOLD_ID', HOUSEHOLD)
  vi.stubEnv('TELEGRAM_BOT_TOKEN', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('gates', () => {
  it('refuses a missing, wrong or malformed token on every endpoint without touching the database', async () => {
    for (const token of [null, 'salah-salah-salah-salah-salah', `${TOKEN}x`, 'pendek']) {
      expect((await ingestPost(request('', { items: [ITEM] }, token))).status).toBe(401)
      expect((await questionsGet(request('/pertanyaan', undefined, token))).status).toBe(401)
      expect((await answerPost(request('/jawab', { prompt_id: HOUSEHOLD, skip: true }, token))).status).toBe(401)
    }
    expect(stub.calls).toHaveLength(0)
  })

  it('refuses every token while the hash is unset', async () => {
    vi.stubEnv('INGEST_TOKEN_SHA256', '')
    expect((await ingestPost(request('', { items: [ITEM] }))).status).toBe(401)
    expect(stub.calls).toHaveLength(0)
  })

  it('answers 503 rather than guessing a household', async () => {
    vi.stubEnv('INGEST_HOUSEHOLD_ID', '')
    expect((await ingestPost(request('', { items: [ITEM] }))).status).toBe(503)
    expect(stub.calls).toHaveLength(0)
  })

  it('slows one caller down after thirty requests a minute', async () => {
    const statuses = []
    for (let i = 0; i < 31; i++) statuses.push((await questionsGet(request('/pertanyaan', undefined, 'x', '10.9.9.9'))).status)
    expect(statuses.at(-1)).toBe(429)
  })
})

describe('bodies', () => {
  it('refuses a body that is not JSON or not the expected shape', async () => {
    expect((await ingestPost(request('', 'not json'))).status).toBe(400)
    expect((await ingestPost(request('', { items: [] }))).status).toBe(400)
    expect((await ingestPost(request('', { items: Array(501).fill(ITEM) }))).status).toBe(400)
    expect((await answerPost(request('/jawab', { prompt_id: 'not-a-uuid', skip: true }))).status).toBe(400)
    expect((await answerPost(request('/jawab', { prompt_id: HOUSEHOLD }))).status).toBe(400)
    expect(stub.calls).toHaveLength(0)
  })

  it('names the household from configuration on every statement, never from the body', async () => {
    await ingestPost(request('', { items: [{ ...ITEM, household_id: 'aaaaaaaa-0000-0000-0000-000000000000' }] }))
    const household = stub.calls.filter((call) => call.sql.includes('household_id'))
    expect(household.length).toBeGreaterThan(0)
    for (const call of household) {
      expect(call.params).not.toContain('aaaaaaaa-0000-0000-0000-000000000000')
    }
    expect(stub.calls.some((call) => call.params.includes(HOUSEHOLD))).toBe(true)
  })

  it('reports an invalid item by index without failing the batch', async () => {
    const response = await ingestPost(request('', { items: [{ ...ITEM, kind: 'detail' }] }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.outcomes).toEqual([{ index: 0, result: 'rejected', reason: expect.any(String) }])
  })
})
