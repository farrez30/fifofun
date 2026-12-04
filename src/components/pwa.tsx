'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { useOffline } from 'next/offline'
import { formatJakarta } from '@/lib/datetime'

const noSubscription = () => () => {}

/** The cache sw.js keeps the home page in, whatever its version suffix. */
const PAGE_CACHE = 'fifofun-pages-'
/* Top on a phone, bottom from the small breakpoint up; the reason is on the
   offline banner below. */
const BANNER =
  'fixed inset-x-0 top-0 z-50 border-b border-warn/40 bg-warn-wash px-4 pb-3 pt-[calc(0.75rem+var(--spacing-safe-t))] text-center text-sm text-ink sm:bottom-0 sm:top-auto sm:border-b-0 sm:border-t sm:py-3'

/**
 * When the saved home page was fetched, as a person would say it. Read from
 * the meta tag sw.js writes into the copy it serves offline, and from nowhere
 * else: a page that came from the network has no such tag.
 */
export function savedAtLabel(iso: string, now: Date): string {
  const saved = new Date(iso)
  const sameDay = formatJakarta(saved, 'iso-date') === formatJakarta(now, 'iso-date')
  const time = formatJakarta(saved, 'iso-time')
  return sameDay ? `pukul ${time}` : `${formatJakarta(saved, 'date')} pukul ${time}`
}

/**
 * Progressive web app plumbing: register the worker, and say something when the
 * network drops.
 *
 * The banner exists because the framework now holds a failed navigation or
 * Server Action pending and retries it when the connection returns, which is the
 * right behaviour and looks identical to a slow server. Without a word on screen
 * a user watching a spinner cannot tell the difference between waiting and
 * broken, and will reload, which loses the pending action.
 */
export function ProgressiveWebApp() {
  const offline = useOffline()
  const pathname = usePathname()
  const [registered, setRegistered] = useState(false)
  // The tag never changes once the document exists, so there is nothing to
  // subscribe to; null on the server, where no saved copy can exist.
  const savedAt = useSyncExternalStore(
    noSubscription,
    () => document.querySelector<HTMLMetaElement>('meta[name="fifofun-saved-at"]')?.content ?? null,
    () => null,
  )

  /*
    Signing out is a Server Action that redirects in place, so the worker never
    sees a request for /login and cannot drop the saved home page itself. The
    page can: landing on /login, for any reason, empties it.
  */
  useEffect(() => {
    if (pathname !== '/login' || !('caches' in window)) return
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PAGE_CACHE)).map((key) => caches.delete(key))))
      .catch(() => {})
  }, [pathname])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    /*
      Production only, and in development the opposite: unregister and empty
      the caches. The worker serves /_next/static cache-first on the promise
      that those names are content-hashed — true of a build, false of `next
      dev`, where Turbopack names a chunk by its module path and rewrites the
      CONTENT in place. A dev client that ever cached the stylesheet then kept
      it forever: new markup, old CSS, and the dashboard rendered as a narrow
      column because the deck's containment utilities were not in the file it
      was being served. The cleanup heals any client that was poisoned before
      this guard existed; it needs one reload to let go, which dev can afford.
    */
    if (process.env.NODE_ENV !== 'production') {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => Promise.all(registrations.map((r) => r.unregister())))
        .catch(() => {})
      if ('caches' in window) {
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          .catch(() => {})
      }
      return
    }

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(() => setRegistered(true))
      // A worker that fails to register costs offline support and nothing else,
      // so it is not worth interrupting anyone over.
      .catch(() => setRegistered(false))
  }, [])

  /*
    A page served from the saved copy says so for as long as it is on screen,
    online or not: its figures are as old as the copy, and the connection
    coming back does not change that until the page is loaded again.
  */
  if (savedAt) {
    const when = savedAtLabel(savedAt, new Date())
    return (
      <div role="status" aria-live="polite" className={BANNER}>
        <span aria-hidden="true" className="mr-2 text-warn">
          ▲
        </span>
        {offline
          ? `Tidak ada koneksi. Angka di halaman ini tersimpan ${when} dan bisa sudah berubah.`
          : `Angka di halaman ini tersimpan ${when}. Muat ulang untuk angka terbaru.`}
      </div>
    )
  }

  if (!offline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      /*
        Top on a phone, bottom from the small breakpoint up.

        Not a style choice. The tab bar is fixed to the bottom edge, and so was
        this, so the two covered each other. Offsetting it above the bar was the
        other option and it is wrong on the three screens that have no bar:
        login, join and the legal pages would show a banner floating 64px off
        the bottom for no reason. The top is also where a phone puts
        connectivity, and it is clear of the notch here.
      */
      className={BANNER}
    >
      <span aria-hidden="true" className="mr-2 text-warn">
        ▲
      </span>
      Tidak ada koneksi. Yang sedang kamu kerjakan ditahan dan dikirim ulang
      begitu jaringan kembali
      {registered ? ', jadi jangan muat ulang halaman ini.' : '.'}
    </div>
  )
}
