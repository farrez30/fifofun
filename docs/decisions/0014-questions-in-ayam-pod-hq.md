# 0014: Category questions live in Ayam Pod HQ, asked through Hermes's bot

- Date: 2026-12-05
- Status: Accepted (amends ADR 0012: where the questions are asked)

## Context
ADR 0012 asks Farrez about each bank row pushed by Agent OS through a dedicated bot, @fifofun_farrez_bot, in a private chat. Farrez's first answer had been "gabungan semuanya, secara aman, tanpa bentrok"; a second chat outside his assistant group cut against that. His assistant already lives in the Telegram group Ayam Pod HQ: @ayam_pod_bot, run by Hermes on the ayam-pod VPS, with a 💰 Home & Finance topic (thread 4). Facts read in Hermes's code on 5 Dec 2026: a plugin can register its own Telegram button handler (`ctx.register_telegram_handler`, wired before the core catch-all); cron-started agents never get the `clarify` or `messaging` tools (`cron/scheduler.py`). Hermes polls Telegram, so the bot cannot also have a webhook.

## Options considered
1. Move @fifofun_farrez_bot into the HQ group as a second bot; Hermes gets FiFoFun tools for typed answers.
2. Hermes asks: questions and buttons come from @ayam_pod_bot in topic 4; a plugin hands button taps to FiFoFun; Hermes's agent handles typed answers, questions and receipts through Agent OS's `fifofun_questions` and `fifofun_answer`.
3. Plugin-only text questions with numbered options, no buttons.

## Decision (decided by: Farrez)
Option 2. FiFoFun still builds every question and keyboard and stays the only holder of question state (first answer wins, ADR 0012). It sends with @ayam_pod_bot's token into `-1006014851877/4`. The `ayam-hq` plugin in ayam-pod forwards matching taps to `/api/telegram` with the webhook secret, only from users Hermes allows. Taps show "Menyimpan…" at once; a failure is an alert, and the buttons come back.

## Reasoning, in Farrez's words
> "hermes harus bisa punya kemampuan tombol dan memberi respon misal sedang memproses atau gagal atau error dan feedback useful lainnya."

The agent recommended option 1 (8/10) for its smaller change; Farrez chose one bot with Hermes's intelligence.

## Consequences
- `TELEGRAM_ALLOWED_CHAT_IDS` accepts `chat/topic`; `TELEGRAM_ALLOWED_USER_IDS` is required for a group, since every member shares its chat id.
- Never call `setWebhook` with @ayam_pod_bot's token. @fifofun_farrez_bot is retired: its webhook is deleted.
- Button taps depend on the VPS being up. When it is down, the rows are still saved and wait in Tinjau.
- A Hermes update could change the plugin handler API; the plugin's tests run before each update.

## Revisit when
Hermes drops `register_telegram_handler`, or Farrez wants questions in more than one group.
