# 0012 — Bank emails pushed by Agent OS, asked about in Telegram

- Date: 2026-12-04
- Status: Accepted

## Context

Agent OS (ayam-pod) already reads Farrez's Gmail, read-only, and parses BCA and
Mandiri (Livin') transaction emails plus Shopee orders. The ledger only learned
about those payments a month later, from the e-Statement. ayam-pod ADR 0004
chose push (option A) over pull, file export or moving the app. This record
covers the FiFoFun side: how pushed rows land, how a person is asked about
them, and how they meet the statement later.

Measured before writing code (4 Dec 2026, owner's own data, read-only):
- The Livin' "No. Referensi" never equals the statement's reference: 0 of 229
  matched. 182 paired on account, amount and time, usually 2 to 3 minutes
  apart, once 55 minutes. 47 had no statement row.
- Over a year, Gmail has per-transaction emails from Mandiri, BCA (25), Flip
  (68), PLN (14), ESB e-receipts (8) and Shopee. GoPay sends only a monthly
  summary; DANA, OVO, ShopeePay and Grab send none; blu, Jago and Jenius only
  promotions.

## Options considered

1. Save first, then ask in Telegram with buttons and free text.
2. Ask first, save only once answered.
3. Save silently for the review screen.

For who asks: the FiFoFun bot alone; the Hermes bot alone; or FiFoFun owning
the question with both channels able to answer. For statement overlap: fold
automatically when unambiguous, or send every pair to review.

## Decision (decided by: Farrez)

Option 1. FiFoFun owns each question; the bot asks, Agent OS and Hermes can
read and answer through FiFoFun, first answer wins and the other copies are
closed. Mandiri and BCA become money rows; Flip, PLN, e-receipts and Shopee
only attach to the row they describe. E-wallet top-ups are transfers to the
wallet account. A statement row folds in its email twin when the pair is
unambiguous; the rest goes to the existing duplicate review.

## Reasoning

In Farrez's words: "gabungan semuanya, secara aman, tanpa bentrok" and
"semuanya, kan bisa terbaca dari gmail". Saving first means an unanswered
question costs a category, never a transaction.

## Consequences

- `POST /api/impor/email` takes the contract in `src/lib/ingest/contract.ts`
  (fixture `ingest-contract.json`, the same file in ayam-pod).
  `GET /api/impor/email/pertanyaan` and `POST /api/impor/email/jawab` serve
  Agent OS. One token for all three: sha256 in `INGEST_TOKEN_SHA256`, household
  in `INGEST_HOUSEHOLD_ID`, same gate as ADR 0008.
- Rows land as `source = 'email'`, `dedupe_key = agentos:<source>:<ref>`,
  `needs_review = true`. Only rows from the last 72 hours are asked about, so
  a first backfill does not flood the chat.
- New tables `category_prompts` (one per row, locked with `FOR UPDATE` while
  answered) and `transaction_details` (receipts), migration 0018, RLS like 0017.
- The statement import folds email twins before pairing suspected duplicates;
  the merge and keep-both actions now accept `email` rows beside `manual` ones.
- A transfer whose destination the email does not name is filed as spending
  and asked "which account?" (the account-sides constraint needs both sides).
- Revisit when a wallet starts sending per-transaction emails, when Livin'
  references start matching the statement, or when a second household needs
  its own token.
