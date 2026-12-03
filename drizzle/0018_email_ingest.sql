-- Bank emails pushed by Agent OS (ADR 0012): the question asked about each new
-- row, and the receipts (Flip, PLN, e-receipts, Shopee) that describe a row
-- without being one.
--
-- Everything above the hand-written section is generated from
-- src/db/schema.ts; the policy, grant and checks follow 0017.

CREATE TABLE "category_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"kind" text DEFAULT 'category' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answered_via" text,
	"answered_at" timestamp with time zone,
	"awaiting_chat" text,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transaction_details" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"transaction_id" uuid,
	"source" text NOT NULL,
	"ref" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"amount" bigint NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "category_prompts" ADD CONSTRAINT "category_prompts_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_prompts" ADD CONSTRAINT "category_prompts_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_details" ADD CONSTRAINT "transaction_details_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_details" ADD CONSTRAINT "transaction_details_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "category_prompts_transaction_unique" ON "category_prompts" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "category_prompts_open_idx" ON "category_prompts" USING btree ("household_id","created_at") WHERE status = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_details_ref_unique" ON "transaction_details" USING btree ("household_id","source","ref");--> statement-breakpoint
CREATE INDEX "transaction_details_transaction_idx" ON "transaction_details" USING btree ("transaction_id");
--> statement-breakpoint
-- Hand written from here.
alter table public.category_prompts enable row level security;
--> statement-breakpoint
alter table public.transaction_details enable row level security;
--> statement-breakpoint
create policy category_prompts_member_access on public.category_prompts
  for all to authenticated
  using (household_id in (select public.current_user_households()))
  with check (household_id in (select public.current_user_households()));
--> statement-breakpoint
create policy transaction_details_member_access on public.transaction_details
  for all to authenticated
  using (household_id in (select public.current_user_households()))
  with check (household_id in (select public.current_user_households()));
--> statement-breakpoint
-- Neon has no default privileges (0016): a table without its grant is unreadable.
grant select, insert, update, delete on public.category_prompts to authenticated;
--> statement-breakpoint
grant select, insert, update, delete on public.transaction_details to authenticated;
--> statement-breakpoint
-- The writers are the only code that sets these; this is the last place that
-- can refuse a typo that would leave a question neither open nor closed.
alter table public.category_prompts add constraint category_prompts_values check (
  kind in ('category', 'account')
  and status in ('open', 'answered', 'skipped')
  and (answered_via is null or answered_via in ('telegram', 'agentos', 'app'))
  and jsonb_typeof(messages) = 'array'
);
--> statement-breakpoint
alter table public.transaction_details add constraint transaction_details_values check (
  source in ('flip', 'pln', 'esb', 'shopee')
  and amount > 0
);
