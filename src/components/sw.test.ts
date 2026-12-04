import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { savedAtLabel } from './pwa'

/*
  public/sw.js, run as the browser runs it: one script evaluated against a
  global `self`, its listeners driven by events. The fakes behave like the real
  things where it matters here: a cache keeps a Response and hands back a
  fresh copy each time, fetch rejects when the network is gone, and a
  navigation that would be redirected comes back opaque and not ok.
*/

const SOURCE = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')
const ORIGIN = 'https://fifofun.example'
const PAGE = '<!doctype html><html><head><title>Ringkasan</title></head><body>Rp126.375</body></html>'
const DAY = 24 * 60 * 60 * 1000

type Listener = (event: unknown) => void

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const keyOf = (request: string | Request) =>
    new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname +
    new URL(typeof request === 'string' ? request : request.url, ORIGIN).search
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const store = stores.get(name)!
    return {
      put: async (request: string | Request, response: Response) => void store.set(keyOf(request), response.clone()),
      match: async (request: string | Request) => store.get(keyOf(request))?.clone(),
      delete: async (request: string | Request) => store.delete(keyOf(request)),
      addAll: async (urls: string[]) => urls.forEach((url) => store.set(keyOf(url), new Response('cached ' + url))),
    }
  }
  return {
    stores,
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: string | Request) => {
      for (const store of stores.values()) {
        const hit = store.get(keyOf(request))
        if (hit) return hit.clone()
      }
      return undefined
    },
  }
}

function load(hostname = 'fifofun.example') {
  const listeners = new Map<string, Listener>()
  const caches = fakeCaches()
  const fetch = vi.fn<(request: Request) => Promise<Response>>()
  const self = {
    location: new URL(`https://${hostname}/sw.js`),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: async () => {},
    registration: { unregister: async () => true, showNotification: async () => {} },
    clients: { claim: async () => {}, matchAll: async () => [], openWindow: async () => null },
  }
  vm.runInNewContext(SOURCE, { self, caches, fetch, Response, Headers, URL, Date, Promise, console })
  return { listeners, caches, fetch }
}

/** Dispatches one fetch event and settles everything it asked to wait for. */
async function request(sw: ReturnType<typeof load>, path: string, mode: RequestMode | 'navigate' = 'navigate') {
  let answer: Promise<Response> | undefined
  const pending: Promise<unknown>[] = []
  const event = {
    request: { url: ORIGIN + path, method: 'GET', mode },
    respondWith: (value: Promise<Response>) => void (answer = value),
    waitUntil: (value: Promise<unknown>) => void pending.push(value),
  }
  sw.listeners.get('fetch')!(event)
  const response = answer ? await answer : undefined
  // waitUntil can be called while the answer settles, so drain twice.
  await Promise.all(pending)
  await Promise.all(pending)
  return response
}

async function install(sw: ReturnType<typeof load>) {
  const pending: Promise<unknown>[] = []
  sw.listeners.get('install')!({ waitUntil: (value: Promise<unknown>) => void pending.push(value) })
  await Promise.all(pending)
}

const ok = (body = PAGE) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

describe('sw.js, the saved home page', () => {
  let sw: ReturnType<typeof load>

  beforeEach(async () => {
    vi.useRealTimers()
    sw = load()
    await install(sw)
  })

  it('serves the last home page it saw when the network is gone, stamped with when', async () => {
    sw.fetch.mockResolvedValueOnce(ok())
    await request(sw, '/')

    sw.fetch.mockImplementationOnce(offline)
    const page = await (await request(sw, '/'))!.text()

    expect(page).toContain('Rp126.375')
    const stamp = page.match(/<meta name="fifofun-saved-at" content="([^"]+)">/)?.[1]
    expect(stamp).toBeDefined()
    expect(Math.abs(Date.now() - Date.parse(stamp!))).toBeLessThan(5_000)
  })

  it('saves nothing but the default home view', async () => {
    sw.fetch.mockResolvedValue(ok())
    await request(sw, '/laporan')
    await request(sw, '/?bagian=tren')
    await request(sw, '/?akun=44444444-4444-4444-8444-444444444444')

    sw.fetch.mockImplementation(offline)
    for (const path of ['/', '/laporan', '/?bagian=tren']) {
      expect(await (await request(sw, path))!.text()).toBe('cached /offline')
    }
  })

  it('saves nothing when the reader was not signed in', async () => {
    // A navigation follows redirects manually: the answer is opaque, not ok.
    sw.fetch.mockResolvedValueOnce(Response.error())
    await request(sw, '/')
    sw.fetch.mockImplementationOnce(offline)
    expect(await (await request(sw, '/'))!.text()).toBe('cached /offline')
  })

  it('drops the saved page on the way to the sign-in page', async () => {
    sw.fetch.mockResolvedValueOnce(ok())
    await request(sw, '/')
    // An RSC request for /login, as a client-side navigation sends it.
    await request(sw, '/login?_rsc=1', 'cors')

    sw.fetch.mockImplementationOnce(offline)
    expect(await (await request(sw, '/'))!.text()).toBe('cached /offline')
  })

  it('stops showing a copy older than a day, and deletes it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T08:00:00+07:00'))
    // Loaded after the clock is faked, so the worker reads the same clock.
    sw = load()
    await install(sw)
    sw.fetch.mockResolvedValueOnce(ok())
    await request(sw, '/')

    vi.setSystemTime(new Date('2026-12-04T08:00:00+07:00').getTime() + DAY + 60_000)
    sw.fetch.mockImplementation(offline)
    expect(await (await request(sw, '/'))!.text()).toBe('cached /offline')
    expect(sw.caches.stores.get('fifofun-pages-v3')?.size ?? 0).toBe(0)
  })

  it('caches nothing on a development host', async () => {
    const dev = load('localhost')
    await install(dev)
    dev.fetch.mockResolvedValue(ok())
    expect(await request(dev, '/')).toBeUndefined()
    expect(dev.caches.stores.size).toBe(0)
  })
})

describe('savedAtLabel', () => {
  it('says the time alone for a copy saved today, Jakarta time', () => {
    expect(savedAtLabel('2026-12-04T01:05:00Z', new Date('2026-12-04T10:00:00Z'))).toBe('pukul 08:05')
  })

  it('names the day for a copy saved before midnight in Jakarta', () => {
    // 23:30 WIB on the 3rd is 16:30 UTC; the same UTC date, a different day here.
    expect(savedAtLabel('2026-12-03T16:30:00Z', new Date('2026-12-04T01:00:00Z'))).toBe('03 Des 2026 pukul 23:30')
  })
})
