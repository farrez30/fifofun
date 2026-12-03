import { relations, sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { CASHFLOW_TYPES } from '@/lib/ledger/types'

/**
 * Every table that holds user data carries `householdId`, and row level security
 * is written against it. That single rule is what makes it safe for this
 * repository to be public: the policies, not the client code, decide who can
 * read a row.
 *
 * Money is `bigint` throughout, counted in sen. Postgres `numeric` would also be
 * exact but arrives in JavaScript as a string; `bigint` keeps the arithmetic in
 * one type from the database to the UI.
 */

export const cashflowType = pgEnum('cashflow_type', CASHFLOW_TYPES)

export const accountKind = pgEnum('account_kind', [
  'bank',
  'ewallet',
  'cash',
  'emoney',
  'investment',
])

export const entrySource = pgEnum('entry_source', ['xlsx', 'email', 'manual', 'telegram'])

export const memberRole = pgEnum('member_role', ['owner', 'member'])

export const importStatus = pgEnum('import_status', ['pending', 'reconciled', 'failed'])

export const households = pgTable('households', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** IANA zone; all reporting boundaries are computed in this zone. */
  timezone: text('timezone').notNull().default('Asia/Jakarta'),
  currency: text('currency').notNull().default('IDR'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const householdMembers = pgTable(
  'household_members',
  {
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /** References auth.users(id), which Drizzle does not model. */
    userId: uuid('user_id').notNull(),
    role: memberRole('role').notNull().default('member'),
    displayName: text('display_name'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('household_members_pkey').on(table.householdId, table.userId),
    index('household_members_user_idx').on(table.userId),
  ],
)

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: accountKind('kind').notNull(),
    openingBalance: bigint('opening_balance', { mode: 'bigint' }).notNull().default(sql`0`),
    openingBalanceAt: timestamp('opening_balance_at', { withTimezone: true }),
    /** Masked account number, used to attach an imported statement to an account. */
    reference: text('reference'),
    institution: text('institution'),
    /**
     * Identifiers that mark a movement as this household's own money: phone
     * numbers behind e-wallet biller prefixes, e-money card numbers.
     */
    ownIdentifiers: text('own_identifiers').array().notNull().default([]),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /**
     * The handle the importer and the Telegram bot write to, rather than the
     * account's name. Those two used to look an account up by the string
     * "Bank Mandiri", so renaming an account silently broke every future
     * import with no error anywhere. Null means this account is not fed by
     * either of them.
     */
    key: text('key'),
    /** The institution's own colour as `#rrggbb`, filling the account's chip when picked. */
    color: text('color'),
    /**
     * The institution's app icon, re-encoded on the server to a 64px WebP and
     * kept as base64. It lives here rather than in `public/` because the repo
     * is public and the icons belong to the banks; served by
     * `/akun/[id]/logo` behind the household's own row-level security.
     */
    logo: text('logo'),
    /** Changes whenever the logo does, so its URL can be cached forever. */
    logoHash: text('logo_hash').generatedAlwaysAs(sql`md5(logo)`),
  },
  (table) => [
    index('accounts_household_idx').on(table.householdId),
    uniqueIndex('accounts_key_unique')
      .on(table.householdId, table.key)
      .where(sql`key is not null`),
  ],
)

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    cashflow: cashflowType('cashflow').notNull(),
    /**
     * The group this category belongs to, or null when it is a group itself or
     * stands alone. One level only: a parent may not have a parent of its own,
     * which a trigger enforces because no CHECK can see another row. A category
     * with children never holds transactions; the app refuses that, so a figure
     * is never split between a group and the things inside it.
     */
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'set null',
    }),
    /** Opening balance for savings, sinking fund and goal buckets. */
    openingBalance: bigint('opening_balance', { mode: 'bigint' }).notNull().default(sql`0`),
    /**
     * What this pot is aiming at, and the month it is wanted by. Only savings,
     * sinking funds and goals have either. The spreadsheet kept the pair beside
     * every goal and worked out the rest by hand; both figures here are still a
     * decision the household makes, and everything derived from them is read
     * back out of the ledger.
     */
    targetAmount: bigint('target_amount', { mode: 'bigint' }),
    /** `YYYY-MM`, or null for a pot with no deadline. */
    targetMonth: text('target_month'),
    /**
     * What the household means to put in each month, in sen. The target says
     * where a pot is going; this says how fast, which is the other half of
     * every question the funds page answers.
     */
    plannedMonthly: bigint('planned_monthly', { mode: 'bigint' }),
    /** The same intention as a share of typical income, in basis points (1250 = 12,5%). */
    plannedShareBp: integer('planned_share_bp'),
    /**
     * What a recurring bill costs each month, in sen, and the day of the month
     * it is due. Only bills carry either. The spreadsheet kept both on its
     * Setup sheet; without them the ledger could only guess the amount from
     * past payments and had no idea a bill was late until the month ended.
     */
    billAmount: bigint('bill_amount', { mode: 'bigint' }),
    /** 1 to 31. A 31 in a shorter month means its last day. */
    billDueDay: smallint('bill_due_day'),
    icon: text('icon'),
    color: text('color'),
    /**
     * One sentence saying what belongs here, shown under every category picker.
     *
     * The names are too short to carry their own rules: nothing in "Jajan"
     * says whether a warm meal from a minimarket counts. The household's
     * tie-break lives here instead of in each member's head, so two people
     * filing the same receipt land on the same row.
     */
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (table) => [
    // The spreadsheet needed category names to be unique across every cashflow
    // type because it matched them by text. Scoping the constraint to the
    // cashflow type removes that limitation without losing the safeguard.
    uniqueIndex('categories_unique_name').on(table.householdId, table.cashflow, table.name),
    index('categories_parent_idx').on(table.householdId, table.parentId),
  ],
)

export const importBatches = pgTable(
  'import_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    /** SHA-256 of the uploaded file, which makes re-uploading it idempotent. */
    fileHash: text('file_hash').notNull(),
    format: text('format').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    openingBalance: bigint('opening_balance', { mode: 'bigint' }),
    closingBalance: bigint('closing_balance', { mode: 'bigint' }),
    rowCount: integer('row_count').notNull().default(0),
    status: importStatus('status').notNull().default('pending'),
    /** Reconciliation failures, kept so an import can be explained later. */
    issues: jsonb('issues').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('import_batches_file_unique').on(table.householdId, table.fileHash),
    index('import_batches_household_idx').on(table.householdId),
  ],
)

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    description: text('description').notNull(),
    /** Always positive; direction comes from the cashflow type and the accounts. */
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    cashflow: cashflowType('cashflow').notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    fromAccountId: uuid('from_account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    toAccountId: uuid('to_account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    source: entrySource('source').notNull(),
    /** Bank reference; joins an email notification to its statement row. */
    externalRef: text('external_ref'),
    /** Links a bank fee to the transaction it was charged for. */
    feeParentId: uuid('fee_parent_id'),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id, {
      onDelete: 'set null',
    }),
    /**
     * Stable hash of the source row, so importing the same statement twice, or
     * importing a statement that overlaps an email already recorded, does not
     * create a duplicate.
     */
    dedupeKey: text('dedupe_key'),
    note: text('note'),
    /** Money that only passed through the account on somebody else's behalf. */
    isPassThrough: boolean('is_pass_through').notNull().default(false),
    /** Set until a human has confirmed a low-confidence classification. */
    needsReview: boolean('needs_review').notNull().default(false),
    /**
     * When a person settled this row's category, either directly or by writing a
     * rule that covers it. Null means the category is still the importer's guess.
     *
     * `needs_review` cannot answer this. It marks rows the classifier was unsure
     * about, and the classifier is most confident exactly where it is least
     * useful: it knows a QRIS payment is a QRIS payment and files it under a
     * default category with full confidence, which is a guess nobody agreed to.
     */
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    /**
     * When a person said this row's category is right as it stands, so tidying
     * should stop offering to move it.
     *
     * `confirmed_at` cannot answer this either. Tidying exists precisely because
     * every row in this ledger carries a confirmation stamp it never earned, so
     * a row deliberately left in Other spending looks exactly like a row parked
     * there by the importer. Without somewhere to record the difference, the
     * panel would keep proposing the same rows forever and never reach zero.
     */
    categoryLockedAt: timestamp('category_locked_at', { withTimezone: true }),
    /** Untouched source text, kept because bank formats change without notice. */
    rawDescription: text('raw_description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * The imported row this manual entry appears to duplicate. Set by the
     * import when a manual row matches a freshly inserted bank row on amount,
     * account and time; cleared when a person says they are different, and
     * kept as the audit link when the manual row is merged away.
     */
    duplicateOf: uuid('duplicate_of').references((): AnyPgColumn => transactions.id, {
      onDelete: 'set null',
    }),
    /**
     * The row this one is a part of. One receipt covering two categories is
     * split into children that inherit its time, accounts and source; the
     * parent is soft-deleted so every balance stays exact and re-importing the
     * same statement cannot resurrect it.
     */
    splitOf: uuid('split_of').references((): AnyPgColumn => transactions.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [
    index('transactions_household_time_idx').on(table.householdId, table.occurredAt),
    index('transactions_category_idx').on(table.categoryId),
    index('transactions_review_idx').on(table.householdId, table.needsReview),
    index('transactions_confirmed_idx').on(table.householdId, table.confirmedAt),
    uniqueIndex('transactions_dedupe_unique').on(table.householdId, table.dedupeKey),
    index('transactions_duplicate_idx')
      .on(table.householdId, table.duplicateOf)
      .where(sql`duplicate_of is not null`),
    index('transactions_split_idx')
      .on(table.householdId, table.splitOf)
      .where(sql`split_of is not null`),
  ],
)

export const categorizationRules = pgTable(
  'categorization_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /** Lower runs first, so a specific rule can pre-empt a general one. */
    priority: integer('priority').notNull().default(100),
    matchType: text('match_type').notNull(),
    pattern: text('pattern').notNull(),
    cashflow: cashflowType('cashflow'),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    toAccountId: uuid('to_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    /** Apply silently, or only suggest and wait for confirmation. */
    autoApply: boolean('auto_apply').notNull().default(true),
    hitCount: integer('hit_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('categorization_rules_household_idx').on(table.householdId, table.priority)],
)

export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /** Calendar month as YYYY-MM in the household's own timezone. */
    period: text('period').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    source: text('source').notNull().default('manual'),
  },
  (table) => [uniqueIndex('budgets_unique').on(table.householdId, table.period, table.categoryId)],
)

/**
 * What a week is allowed to cost, for the categories lived by the week.
 *
 * A row is either a standing figure (`ongoing`: from this Monday until a
 * later standing row replaces it) or a one-week exception that leaves the
 * standing figure in place for the weeks after. Weeks before the first
 * standing row are unbudgeted, and so are weeks after a standing row of zero.
 * Kept apart from `budgets` because a month and a week are different
 * questions, and a household may ask both of the same category.
 */
export const weeklyBudgets = pgTable(
  'weekly_budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    /** The Monday the figure applies from, in Jakarta. */
    weekStart: date('week_start').notNull(),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    ongoing: boolean('ongoing').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // A standing figure and an exception may share a Monday; two of either may not.
  (table) => [
    uniqueIndex('weekly_budgets_unique').on(
      table.householdId,
      table.categoryId,
      table.weekStart,
      table.ongoing,
    ),
  ],
)

/**
 * The planner's inputs, kept so a simulation survives a reload.
 *
 * One row per household: this is the household's own answer to "what are we
 * planning for", not a scenario library. Every figure the planner derives is
 * still derived; only what a person typed is stored, and the median the ledger
 * observed is still shown beside a saved income so the two can disagree
 * visibly.
 */
export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    income: bigint('income', { mode: 'bigint' }).notNull(),
    adults: integer('adults').notNull().default(1),
    children: integer('children').notNull().default(0),
    irregularIncome: boolean('irregular_income').notNull().default(false),
    wantsZakat: boolean('wants_zakat').notNull().default(false),
    frameworkId: text('framework_id').notNull(),
    track: text('track').notNull().default('negeri'),
    targetTier: text('target_tier').notNull().default('seimbang'),
    targetSavings: bigint('target_savings', { mode: 'bigint' }).notNull(),
    /** `[{ birthYear, track }]`, the only two fields the children panel ever sets. */
    childPlans: jsonb('child_plans').notNull().default([]),
    goalTarget: bigint('goal_target', { mode: 'bigint' }).notNull(),
    goalYears: integer('goal_years').notNull().default(10),
    goalSaved: bigint('goal_saved', { mode: 'bigint' }).notNull().default(sql`0`),
    hajjMonthly: bigint('hajj_monthly', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('plans_household_unique').on(table.householdId)],
)

/**
 * Where a merchant is, so its spending can be put on a map.
 *
 * A statement names the merchant and never the place, so the household places
 * each one once and every transaction filed under that name follows. The key
 * is `suggestPattern` of the description, the same key the review queue
 * groups by, which is what makes a location set today apply to next month's
 * import as well. One point per merchant: a chain whose outlets share a name
 * is a known blur, and the place someone actually goes is the one they set.
 */
export const merchantLocations = pgTable(
  'merchant_locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    merchantKey: text('merchant_key').notNull(),
    /** What the household calls the place; the statement's name is often cut short. */
    label: text('label').notNull(),
    address: text('address'),
    /** Both null: the household says this merchant has no place (sells online, takes QRIS). */
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    /** `manual` (clicked on the map), `osm` (picked from a search) or `riset` (seeded). */
    source: text('source').notNull().default('manual'),
    /**
     * The days this point is right for, inclusive, in Jakarta. Both null means
     * always. One merchant can be in two places over time: the same "PLN
     * Iconpay" bought electricity for one house and later for another.
     */
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // NULLS NOT DISTINCT, so a merchant still has one open-ended point at most.
  (table) => [
    unique('merchant_locations_unique')
      .on(table.householdId, table.merchantKey, table.validFrom)
      .nullsNotDistinct(),
  ],
)

/**
 * One question to a person about a row that arrived without them (ADR 0012):
 * which category a bank email belongs to.
 *
 * The row is saved first and asked about second, so an unanswered question
 * costs a category, never a transaction. Several channels may show the same
 * question (the bot in each allowed chat, Agent OS for Hermes). Whichever
 * answers first closes it, and the close is a single guarded UPDATE on
 * `status`, so two answers racing each other cannot both apply.
 */
export const categoryPrompts = pgTable(
  'category_prompts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    /**
     * `category`, or `account` for a transfer whose destination the email did
     * not name clearly enough to pick one of the household's accounts.
     */
    kind: text('kind').notNull().default('category'),
    /** `open`, `answered` or `skipped` (left for the review screen). */
    status: text('status').notNull().default('open'),
    /** `telegram` or `agentos`, once answered. */
    answeredVia: text('answered_via'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    /** Chat that tapped "type it" and whose next text message is the answer. */
    awaitingChat: text('awaiting_chat'),
    /** Every message showing this question, `[{ chat, message }]`, so all of them can be closed. */
    messages: jsonb('messages').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('category_prompts_transaction_unique').on(table.transactionId),
    index('category_prompts_open_idx')
      .on(table.householdId, table.createdAt)
      .where(sql`status = 'open'`),
  ],
)

/**
 * A receipt that describes money another row already moved: a Flip transfer,
 * a PLN token, a restaurant e-receipt, a Shopee order.
 *
 * These never become transactions, because the bank or wallet row is the
 * movement and counting the receipt too would spend the money twice. They are
 * kept beside it instead, matched on amount and time when the pair is clear,
 * and left unmatched (`transaction_id` null) when it is not.
 */
export const transactionDetails = pgTable(
  'transaction_details',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    transactionId: uuid('transaction_id').references(() => transactions.id, {
      onDelete: 'set null',
    }),
    /** Where the receipt came from: `flip`, `pln`, `esb`, `shopee`. */
    source: text('source').notNull(),
    ref: text('ref').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    title: text('title').notNull(),
    body: text('body'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('transaction_details_ref_unique').on(table.householdId, table.source, table.ref),
    index('transaction_details_transaction_idx').on(table.transactionId),
  ],
)

export const householdsRelations = relations(households, ({ many }) => ({
  members: many(householdMembers),
  accounts: many(accounts),
  categories: many(categories),
  transactions: many(transactions),
}))

export const transactionsRelations = relations(transactions, ({ one }) => ({
  household: one(households, {
    fields: [transactions.householdId],
    references: [households.id],
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
  fromAccount: one(accounts, {
    fields: [transactions.fromAccountId],
    references: [accounts.id],
    relationName: 'fromAccount',
  }),
  toAccount: one(accounts, {
    fields: [transactions.toAccountId],
    references: [accounts.id],
    relationName: 'toAccount',
  }),
}))

/**
 * The household's own few lines under the three-month summary ("Mulai Okt:
 * nabung 1 jt/bln"). Plain text and the only free text on that page, one row
 * per household, so saving is an upsert.
 */
export const summaryNotes = pgTable('summary_notes', {
  householdId: uuid('household_id')
    .primaryKey()
    .references(() => households.id, { onDelete: 'cascade' }),
  body: text('body').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const householdInvites = pgTable(
  'household_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /**
     * SHA-256 of the code. The code itself is shown once, when it is issued,
     * and never stored, so a copy of this table is a set of hashes rather than
     * a set of working invitations.
     */
    codeHash: text('code_hash').notNull().unique(),
    /** References auth.users(id), which Drizzle does not model. */
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    redeemedBy: uuid('redeemed_by'),
  },
  (table) => [index('household_invites_household_idx').on(table.householdId)],
)

export const accountsRelations = relations(accounts, ({ one }) => ({
  household: one(households, {
    fields: [accounts.householdId],
    references: [households.id],
  }),
}))

export const plansRelations = relations(plans, ({ one }) => ({
  household: one(households, {
    fields: [plans.householdId],
    references: [households.id],
  }),
}))

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  household: one(households, {
    fields: [categories.householdId],
    references: [households.id],
  }),
  transactions: many(transactions),
}))
