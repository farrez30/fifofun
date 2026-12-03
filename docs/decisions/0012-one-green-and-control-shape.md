# 0012 — One green for "good", and buttons at the card radius

- Date: 2026-12-04
- Status: Accepted (amends ADR 0010 on the colour of `under`)

## Context

The unslop audit (docs/riset/2026-12-04-pindah-stack-dan-audit-unslop.md, U3
and U9) found two leftovers that each reversed an earlier, deliberate choice:

- U3: two greens on one screen. The accent (olive #3f6b00 / lime #c8f53a) means
  "still safe" in the Kokpit, while money in, months with money left and
  success states used `under` = systemMint. ADR 0010 kept mint so that money in
  and money over budget would not be a red–green pair.
- U9: every button was a capsule (the iOS 26 default) beside 10px fields and
  10px cards.

Farrez chose from a board of real screenshots (dummy data, both themes).

## Options considered

U3: A keep mint; B `under` = accent; C `under` = plain ink with a `+` sign.
Measured deltaE76 against red `over`, Machado 2009 full severity, light theme:
mint 52, accent 18, ink 68 for a deutan reader (dark theme 41 / 41 / 43).
U9: A keep capsules; B `--radius-md` (10px), capsule only for the segmented
control.

## Decision (decided by: Farrez)

U3 option B, with a sign on every figure drawn in `under`. U9 option B.

## Reasoning

"Satu hijau di seluruh app, dengan tanda + supaya warna bukan satu-satunya
penanda." (Drafted by the agent from Farrez's two choices, not corrected.)

The agent's assessment, kept on record: C scored 7/10 and B 3/10, because B
brings back the light-mode deutan collision ADR 0010 avoided. The sign rule is
what makes B acceptable: the colour is never the only cue.

## Consequences

- `--color-under` and `--color-under-wash` alias the accent tokens. The token
  names stay, so no component changed colour by hand.
- Masuk and a positive Selisih on Laporan and in the cashflow chart now print
  `+`. Any new figure in `under` must carry a sign or a glyph.
- The allocation bar no longer tells min from max by colour; the label does.
- `BUTTON_BASE` uses `rounded-md`. DESIGN.md §4 updated.

Revisit if a colour-blind reader reports confusing money in with over budget,
or if the app adopts a design where the accent stops meaning "good".
