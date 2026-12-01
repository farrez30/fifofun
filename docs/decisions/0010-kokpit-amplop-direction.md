# 0010 — Kokpit Amplop: a daily answer first, budgets as envelopes

- Date: 2026-12-02
- Status: Accepted

## Context

The Apple-style interface (DESIGN.md §1, ADR 0007) was tidy but, in Farrez's
words, generic, slow to use (Catat asked for seven fields and put the amount
last), too dense, and not memorable. Four directions were compared on a board
with the same dummy data: Apple polished, Buku Kas (ledger paper), Kokpit (one
daily answer), Amplop (envelopes). Farrez liked Kokpit and Amplop and asked for
a development of both with text and figures that are easy to read. A second
board offered Kokpit Amplop, Argo (odometer digits) and Saku (stacked cards).

## Options considered

- A. Apple, polished: lowest risk, no identity.
- B. Buku Kas: most distinctive, but serif in a money app and two themes to draw.
- C/E. Kokpit Amplop: ring plus per-day figure, categories as envelopes.
- F. Argo: most unique, widest digits, motion to verify per frame.
- G. Saku: most colourful, easiest to make garish.

## Decision

Decided by: Farrez, who picked **E, Kokpit Amplop** ("Saya suka yang kokpit.
Amplop juga bagus ... tulisannya mudah dibaca, angkanya ... menarik dan unik").

- The home screen opens with `KokpitPanel`: a ring (share of the budget spent),
  the amount that can be spent per remaining day, and up to four envelopes
  (worst overrun first) that link to the full list. The arithmetic is pure and
  tested in `src/lib/ledger/kokpit.ts`.
- Palette moves from teal on grey to a green-black canvas with a lime accent in
  dark and an olive accent in light; the semantic token names are unchanged.
- Catat puts Nominal first at the verdict size (24px). The system numeric
  keyboard stays: an in-app keypad would duplicate it and cost screen height.
- After an unslop audit (Farrez: "Terapkan semua"): figures use weight 500, an
  envelope draws a bar only when over or at 85% or more, and the colour tab
  became a small dot beside the name.
- Type stays on the four-step scale plus one verdict figure; the home screen's
  verdict figure is now the per-day amount, so the old "Uang bisa dipakai" stat
  lost its emphasis. The Sora face from the mockups is not added: it would be a
  new dependency, and IBM Plex is the face this repo has measured.

## Consequences

- Anggaran, Laporan, Peta and Dana still use the old surfaces with the new
  colours; they get the envelope pattern in follow-up PRs.
- A household with no budget set sees the derived one ("sesuai kebiasaan"), and
  with none at all a prompt to set one.
- Revisit if the per-day figure proves misleading for irregular income, or if
  lime fails contrast on a surface axe does not cover.
