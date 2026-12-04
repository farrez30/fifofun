# 0013 — The last home page can be read offline

- Date: 2026-12-04
- Status: Accepted (amends the "never cache a page" rule in `public/sw.js`)

## Context

ADR 0011 promised offline support. The service worker already cached the app
shell, icons and an `/offline` page, and on purpose cached no page: a service
worker cache survives sign-out and can be read by whoever holds the device, and
a stale balance looks current.

## Options considered

A. Keep it as is: offline shows "Tidak ada koneksi", never figures. (Agent: 7/10.)
B. Keep the last home page seen, stamped with its time, wiped on sign-out,
   expired after a day. (Agent: 5/10.)

Serwist was not needed for either: the worker is about 200 lines by hand.

## Decision (decided by: Farrez)

B.

## Reasoning

"Angka terakhir tetap bisa dilihat saat tidak ada sinyal." (Drafted by the
agent from Farrez's choice, not corrected.)

## Consequences

- Only `/` without parameters is saved, only after a successful answer to a
  signed-in reader (a redirect is never saved). Other pages still get `/offline`.
- The copy is served with `<meta name="fifofun-saved-at">`; `pwa.tsx` shows
  "Angka di halaman ini tersimpan pukul HH:MM" until the page is loaded fresh.
- Wiped when a request for `/login` passes the worker and when the page lands on
  `/login` (sign-out is a Server Action redirect the worker never sees).
  Verified in Chrome with a real sign-out.
- Older than 24 hours it is deleted, not shown.
- Residual risk: a phone that is lost while signed in shows up to a day of the
  home page offline. Signing out remotely does not reach it.

Revisit if the app gains users other than the household, or if a lost-phone
case makes the residual risk real.
