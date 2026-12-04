/*
  FiFoFun service worker.

  It caches exactly one page: the home page's default view, so the last one
  seen can be read in a dead zone (ADR 0013). Everything else, every other
  page, RSC payload and API response, is never cached. Pages carry balances and
  transaction descriptions, and a service worker cache is ordinary storage that
  is readable by anyone who gets the device. So the one saved page is bounded
  three ways: it is dropped on the way to /login (sign-out, an expired session),
  it expires after a day, and it is served with the time it was saved stamped
  into it, so the page can say the figures may have moved since.

  What it does cache is the immutable build output under /_next/static, whose
  filenames contain a content hash, plus the icons and one offline page. That is
  enough for the app to install, launch instantly, and say something honest when
  the network is gone.
*/

const VERSION = 'v3'
const SHELL = `fifofun-shell-${VERSION}`
const ASSETS = `fifofun-assets-${VERSION}`
const PAGES = `fifofun-pages-${VERSION}`

const HOME = '/'
const SAVED_AT = 'x-fifofun-saved-at'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

const OFFLINE_URL = '/offline'

const PRECACHE = [OFFLINE_URL, '/icon.svg', '/icon-192.png', '/icon-512.png']

/*
  The cache-first rule below is only sound where /_next/static names carry a
  content hash — a production build. `next dev` names a chunk by its module
  PATH and rewrites the content in place, so a development client that ever
  cached the stylesheet was then served that snapshot forever: new markup,
  old CSS, and the dashboard collapsing into a narrow column because the
  deck's containment utilities were missing from the file. The worker script
  itself is the one thing a poisoned client always fetches fresh (it ships
  with no-cache), so the cure has to live here: on a development host this
  version empties every cache and unregisters itself. VERSION bumped to v2 so
  the byte-diff reaches every client that installed v1.
*/
const DEV_HOST =
  self.location.hostname === 'localhost' ||
  self.location.hostname === '127.0.0.1' ||
  /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(self.location.hostname)

self.addEventListener('install', (event) => {
  event.waitUntil(
    (DEV_HOST ? Promise.resolve() : caches.open(SHELL).then((cache) => cache.addAll(PRECACHE)))
      // Take over as soon as the new worker is ready rather than waiting for
      // every tab to close, which in an installed app can be never.
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('fifofun-') && (DEV_HOST || !key.endsWith(VERSION)))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => (DEV_HOST ? self.registration.unregister() : undefined))
      .then(() => self.clients.claim()),
  )
})

/** Keeps a copy of the home page with the time it was fetched. */
function saveHome(response) {
  const headers = new Headers(response.headers)
  headers.set(SAVED_AT, new Date().toISOString())
  return response
    .clone()
    .text()
    .then((body) => caches.open(PAGES).then((cache) => cache.put(HOME, new Response(body, { status: 200, headers }))))
}

/**
 * The saved home page, if it is younger than a day, with the save time written
 * into its head where the page can read it. Older than that it is deleted:
 * yesterday's balances are not worth showing as anything.
 */
function savedHome() {
  return caches.open(PAGES).then((cache) =>
    cache.match(HOME).then((hit) => {
      if (!hit) return null
      const savedAt = hit.headers.get(SAVED_AT)
      if (!savedAt || Date.now() - Date.parse(savedAt) > MAX_AGE_MS) {
        return cache.delete(HOME).then(() => null)
      }
      return hit.text().then(
        (body) =>
          new Response(body.replace('<head>', `<head><meta name="fifofun-saved-at" content="${savedAt}">`), {
            status: 200,
            headers: hit.headers,
          }),
      )
    }),
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  // A development server serves everything mutable; touch nothing.
  if (DEV_HOST) return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Whoever is heading for the sign-in page is not the person the saved page
  // belongs to any more, or soon will not be.
  if (url.pathname === '/login') {
    event.waitUntil(caches.delete(PAGES))
  }

  // Build output is content-hashed, so a cached copy can never be stale and is
  // always safe to serve without touching the network.
  if (url.pathname.startsWith('/_next/static/') || PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(ASSETS).then((cache) => cache.put(request, copy))
            }
            return response
          }),
      ),
    )
    return
  }

  // Navigations always go to the network first. On failure the home page falls
  // back to its saved copy, stamped with its age; every other page, and a home
  // page older than a day, gets the offline page.
  if (request.mode === 'navigate') {
    const home = url.pathname === HOME && url.search === ''
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only a page that was actually served to a signed-in reader: a
          // redirect means the session is gone and the answer is /login.
          if (home && response.ok && !response.redirected) event.waitUntil(saveHome(response))
          return response
        })
        .catch(() =>
          (home ? savedHome() : Promise.resolve(null)).then((saved) => saved ?? caches.match(OFFLINE_URL)),
        ),
    )
  }
})

self.addEventListener('push', (event) => {
  if (!event.data) return

  const payload = event.data.json()
  event.waitUntil(
    self.registration.showNotification(payload.title ?? 'FiFoFun', {
      body: payload.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: payload.tag ?? 'fifofun',
      data: { url: payload.url ?? '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = event.notification.data?.url ?? '/'

  // Focus an existing window rather than opening a second copy of the app.
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (new URL(client.url).pathname === target && 'focus' in client) return client.focus()
      }
      return self.clients.openWindow(target)
    }),
  )
})
