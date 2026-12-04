# 0011 — Stay on Next.js; Rust enters through the statement parser

- Date: 2026-12-04
- Status: Accepted

## Context

Farrez asked whether FiFoFun should move to Rust, Rust + Laravel, or Svelte. His
reasons: the app feels slow, he wants to learn Rust and Svelte, cheaper hosting,
lighter and offline, and possibly opening it to the public. Measured in
production (docs/riset/2026-12-04-pindah-stack-dan-audit-unslop.md): warm server
responses take 60–90 ms, while the home page ships 1 MB of HTML (553 KB inlined
RSC data), 2 MB of JS and 5,320 DOM nodes over 12 phone screens. The 15k lines
of pure TypeScript in `src/lib` and their 11k lines of tests move free to any JS
framework and must be rewritten for Rust or PHP.

## Options considered

- A. Stay on Next.js, slim the payload, add offline (4–7 days).
- A+E. A, plus the Mandiri statement parser and reconciliation rewritten in Rust,
  compiled to WebAssembly, held to the existing tests as golden output (12–22 days).
- B. SvelteKit UI over the same lib, Drizzle and Better Auth (25–40 days).
- C. Axum + sqlx API with a SvelteKit front end (60–100 days).
- C2. Full Rust with Leptos or Dioxus (pre-1.0, larger WASM than JS).
- D. Laravel + Inertia + Svelte (50–80 days, PHP backend).

Recommended by Claude: A+E.

## Decision (decided by: Farrez)

A+E.

## Reasoning

"Yang terasa lambat dibereskan dulu, Rust dipelajari di bagian yang nyata tanpa
menghentikan app." (Drafted by the agent as an answer option; Farrez picked it,
not corrected.)

## Consequences

- Work lands in order: unslop findings U1–U9, a slimmer home page and paged
  Laporan/Peta, an offline service worker, then a `crates/` Rust parser behind a
  flag until its output matches the TypeScript one on every sample statement.
- The repo gains a second toolchain (Rust, wasm-pack) in CI and the Vercel build.
- Leaving Vercel Hobby becomes necessary only if the app goes public commercially.
- Addendum, as built (`crates/fifofun-statement`): no wasm-pack and no Rust on
  Vercel. The `.wasm` is committed, CI rebuilds it with rustc 1.100.1 and fails
  on any byte of difference, and the import uses it only when
  `STATEMENT_PARSER=rust`. Reproducing it byte for byte on Windows and Linux
  ruled out dependencies with build scripts or proc macros (serde_json,
  wasm-bindgen), so the module has its own JSON and a plain WebAssembly ABI.
  `pnpm emas:statement <folder>` compares both pipelines on real statements.
- Revisit if mobile Lighthouse stays below 70 after the payload work (that points
  at React's runtime and raises B), or if Farrez puts a Rust career ahead of the
  app moving forward (raises C).
