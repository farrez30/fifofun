import { mkdir, writeFile } from 'node:fs/promises'
import type { ReactElement } from 'react'
import { AppShell } from '@/components/app-shell'
import { ShellFallback } from '@/components/shell-fallback'
import { StatCarousel } from '@/components/stat-carousel'
import { DashboardSkeleton } from '@/app/skeleton'
import { BillsPanel } from '@/components/bills-panel'
import { ReceivablesPanel } from '@/components/receivables-panel'
import { Stat } from '@/components/money'
import { reviewBills } from '@/lib/ledger/bills'
import { reviewReceivables } from '@/lib/ledger/receivables'
import type { CashflowType, LedgerEntry } from '@/lib/ledger/types'
import { CashflowChart } from '@/components/cashflow-chart'
import { BudgetBullet } from '@/components/chart/budget-bullet'
import { KokpitPanel } from '@/components/kokpit'
import { buildKokpit } from '@/lib/ledger/kokpit'
import { CrunchTimeline } from '@/components/chart/crunch-timeline'
import { FoldedCategories, Sankey } from '@/components/chart/sankey'
import { BalanceTrend } from '@/components/chart/balance-trend'
import { BalanceSwitch } from '@/components/chart/balance-switch'
import { CategorySparks } from '@/components/chart/category-sparks'
import { Waterfall } from '@/components/chart/waterfall'
import { FundsPanel } from '@/app/dana/funds-panel'
import { reviewBudget } from '@/lib/ledger/budget'
import { buildCategoryTrends } from '@/lib/ledger/category-trend'
import { buildFlow } from '@/lib/ledger/flow'
import { restateBalances } from '@/lib/ledger/restate'
import { reviewFunds } from '@/lib/ledger/funds'
import type { MonthlySeries, MonthlyStatement } from '@/lib/ledger/monthly'
import { parseIdAmount as idr } from '@/lib/money'
import { AdherenceBullet } from '@/components/chart/adherence-bullet'
import { assessAdherence } from '@/lib/planning/adherence'
import type { FinancialSnapshot } from '@/lib/planning/ratios'
import { GoalGlidepath } from '@/components/chart/goal-glidepath'
import { projectFamily } from '@/lib/planning/children'
import { monthlyContribution, suggestInstrument } from '@/lib/planning/goals'
import { AllocationPanel } from '@/components/plan/allocation-panel'
import { ChildrenPanel } from '@/components/plan/children-panel'
import { GapPanel } from '@/components/plan/gap-panel'
import { GoalsPanel } from '@/components/plan/goals-panel'
import { HouseholdInputs } from '@/components/plan/household-inputs'
import { RatioPanel } from '@/components/plan/ratio-panel'
import type { HouseholdProfile } from '@/lib/planning/allocation'
import type { ChildPlan } from '@/lib/planning/children'
import { templateProfile } from '@/lib/planning/lifestyle'
import { AccountMark, CashflowChip, CategoryMark, DirectionMark } from '@/components/marks'
import { TransactionTable } from '@/components/transaction-table'
import { Pager } from '@/components/pager'
import { SegmentNav } from '@/components/segment-nav'
import { BudgetTable } from '@/app/anggaran/budget-table'
import { CashflowBreakdown, CategoryBreakdown, PeriodReport } from '@/components/period-report'
import { ViewSwitch } from '@/components/view-switch'
import { TidyPanel } from '@/app/tinjau/tidy-panel'
import { summarisePeriod } from '@/lib/ledger/period'
import { buildBudgetPlan, type BudgetCategory } from '@/lib/ledger/budget-plan'
import { buildBudgetYear } from '@/lib/ledger/budget-year'
import { YearStrip } from '@/app/anggaran/year-strip'
import { CarryChart } from '@/app/anggaran/carry-chart'
import { buildCarrySeries } from '@/lib/ledger/carry'
import type { MonthCategoryTotals } from '@/lib/ledger/categories'
import { EditEntryForm, type EntryView } from '@/app/transaksi/[id]/edit-form'
import { SplitForm } from '@/app/transaksi/[id]/split-form'
import { editableFields } from '@/lib/ledger/edit'
import { AccountsPanel, type AccountView } from '@/app/pengaturan/accounts-panel'
import { AccountForm } from '@/app/pengaturan/account-form'
import { CategoriesPanel, type CategoryView } from '@/app/pengaturan/categories-panel'
import { CategoryForm } from '@/app/pengaturan/category-form'
import { QueueControls } from '@/app/tinjau/queue-controls'
import { ReviewQueue } from '@/app/tinjau/review-queue'
import { ImportForm } from '@/app/impor/import-form'
import type { ImportReport } from '@/app/impor/import-statement'
import { EntryForm } from '@/app/catat/entry-form'
import { AdjustBalanceForm, type BalanceRow } from '@/app/catat/adjust-balance'
import { DuplicatesPanel } from '@/app/catat/duplicates-panel'
import { RecentEntries } from '@/app/catat/recent-entries'
import type { DuplicateView } from '@/app/catat/duplicates-view'
import { Balances } from '@/components/balances'
import { AccountScope } from '@/components/account-scope'
import type { AccountMovement } from '@/lib/ledger/monthly'
import { categoryHue } from '@/lib/ledger/palette'
import { formatIdr } from '@/lib/money'
import { groupBySuggestion } from '@/lib/ledger/rules'
import { summariseQueue } from '@/app/tinjau/summary'
import type { UnconfirmedRow } from '@/lib/queries/household'
import { ACCOUNT_KINDS, CASHFLOW_TYPES } from '@/lib/ledger/types'
import { ACCOUNT_KIND_LABELS, DIRECTION_LABELS, type Direction } from '@/lib/ledger/direction'
import { SEED_PALETTE } from '@/lib/ledger/palette'
import { PlaceTable } from '@/app/peta/place-table'
import { PlaceList } from '@/app/peta/place-list'
import { PlacingPanel } from '@/app/peta/placing-panel'
import { OnlineList } from '@/app/peta/online-list'
import { summariseOnline } from '@/lib/ledger/online'
import { WaitingList } from '@/app/peta/waiting-list'
import { GroupLegend } from '@/app/peta/group-legend'
import { SummaryView } from '@/app/ringkasan/summary-view'
import { summariseMonths } from '@/lib/ledger/summary'
import { QueueCard } from '@/app/peta/queue-card'
import type { PlacePoint, WaitingMerchant } from '@/app/peta/view-model'
import { documentFor, FIXTURE_DIR } from './render'

/**
 * Every chart, rendered to a page of its own before the browser tests run.
 *
 * The rendering happens here rather than inside a spec because the Playwright
 * runner compiles JSX with the factory belonging to its component-testing mode,
 * which produces objects React declines to render. Rendering in a plain `tsx`
 * script sidesteps that entirely and costs one line in the test command.
 *
 * The numbers are real ones taken from the ledger. A chart that behaves for
 * tidy round figures and badly for a household whose months differ by a factor
 * of forty should fail here, not on the dashboard.
 */

function statement(income: bigint, spending: bigint): MonthlyStatement {
  return {
    saldoAwal: 0n,
    income,
    fromAsset: 0n,
    investSavings: 0n,
    bills: 0n,
    sinkingFund: 0n,
    financialGoals: 0n,
    debtPayment: 0n,
    spending,
    piutang: 0n,
    sisaUang: income - spending,
  }
}

// The first month is the one that matters: Rp224rb of spending against Rp6,1jt
// of income is the flattest bar in the series, and the first to disappear if
// the scale is wrong.
const SERIES: MonthlySeries[] = [
  { month: '2024-09', statement: statement(idr('6.100.000,00'), idr('224.000,00')) },
  { month: '2024-10', statement: statement(idr('8.100.000,00'), idr('11.700.000,00')) },
  { month: '2024-11', statement: statement(idr('11.400.000,00'), idr('8.600.000,00')) },
  { month: '2026-07', statement: statement(idr('9.300.000,00'), idr('8.002.215,00')) },
]

const DERIVED_REVIEW = reviewBudget(
  '2026-07',
  {
    'Other spending': idr('2.149.081,00'),
    Belanja: idr('1.855.653,00'),
    'Biaya Bank': idr('36.500,00'),
  },
  {
    'Other spending': idr('4.138.307,00'),
    Belanja: idr('2.225.031,00'),
    'Biaya Bank': idr('45.700,00'),
  },
  'derived',
)

/** A budget somebody actually set, with Rp1,2 juta of the month still unassigned. */
const MANUAL_REVIEW = reviewBudget(
  '2026-07',
  { Belanja: idr('4.000.000,00'), Jajan: idr('500.000,00'), Wifi: idr('300.000,00') },
  { Belanja: idr('4.225.031,00'), Jajan: idr('120.000,00'), Wifi: idr('271.950,00') },
  'manual',
)

/** The same household having budgeted more than it earns. */
const OVERCOMMITTED = reviewBudget(
  '2026-07',
  { Belanja: idr('4.000.000,00'), Kosan: idr('2.500.000,00'), Kendaraan: idr('1.000.000,00') },
  { Belanja: idr('4.225.031,00') },
  'manual',
)

const FAMILY = projectFamily(
  [
    { label: 'Anak pertama', birthYear: 2028, track: 'swasta' },
    { label: 'Anak kedua', birthYear: 2031, track: 'swasta' },
  ],
  2026,
)

/** March 2026, where three bills were paid and eight were not. */
let seq = 0
function ledgerRow(
  date: string,
  category: string,
  amount: bigint,
  cashflow: CashflowType,
  extra: Record<string, unknown> = {},
): LedgerEntry & { categoryName: string; accountName?: string | null } {
  seq += 1
  return {
    id: `f${seq}`,
    occurredAt: new Date(`${date}T05:00:00.000Z`),
    description: category,
    amount,
    cashflow,
    categoryId: null,
    fromAccountId: null,
    toAccountId: null,
    source: 'xlsx',
    externalRef: null,
    note: null,
    categoryName: category,
    ...extra,
  }
}

const BILLS = reviewBills(
  [
    ledgerRow('2026-02-05', 'Wifi', idr('271.950,00'), 'bills'),
    ledgerRow('2026-03-05', 'Wifi', idr('271.950,00'), 'bills', { accountName: 'Bank Mandiri' }),
    ledgerRow('2026-03-06', 'Langganan Youtube', idr('25.925,00'), 'bills', {
      accountName: 'Bank Mandiri',
    }),
    ledgerRow('2026-02-08', 'Langganan Spotify', idr('104.900,00'), 'bills'),
    ledgerRow('2025-09-01', 'Langganan DanceFitMe', idr('49.000,00'), 'bills'),
  ],
  '2026-03',
  {
    known: ['Bayar Kontrakan', 'Aeropolis Gym & Pool'],
    // One bill with both halves stated and one with only a date, both late on
    // the 20th, so the set-versus-median label and the lateness are drawn.
    schedule: {
      'Bayar Kontrakan': { amount: idr('1.500.000,00'), dueDay: 5 },
      'Langganan Spotify': { amount: null, dueDay: 8 },
      Wifi: { amount: idr('271.950,00'), dueDay: 31 },
    },
    today: '2026-03-20',
  },
)

const RECEIVABLES = reviewReceivables(
  [
    ledgerRow('2026-03-01', 'Patungan Spotify - Alma', idr('17.500,00'), 'receivable_new'),
    ledgerRow('2026-03-01', 'Patungan Spotify - Alma', idr('17.500,00'), 'receivable_settled'),
    ledgerRow('2026-03-01', 'Patungan Spotify - Hafidz', idr('17.500,00'), 'receivable_new'),
    ledgerRow('2026-01-04', 'Sambal Bakar Om Ben - Wafi', idr('120.000,00'), 'receivable_new'),
    ledgerRow('2026-02-01', 'Sambal Bakar Om Ben - Wafi', idr('40.000,00'), 'receivable_settled'),
  ],
  { asOf: new Date('2026-03-31T05:00:00.000Z') },
)

/**
 * The state this household is actually in: every bill set up, none of them yet
 * recognised in the ledger. It reported itself as "semua tagihan sudah dibayar,
 * Rp0" until the headline learned to tell nothing-due from nothing-recorded.
 */
const BILLS_UNTOUCHED = reviewBills([], '2026-07', {
  known: ['Wifi', 'Langganan Spotify', 'Bayar Kontrakan'],
})

/**
 * Three pots in the three states that matter: a goal whose deadline the current
 * rate will miss, a goal with a target and no deadline, and a pot with neither.
 */
const FUNDS = reviewFunds(
  [
    ledgerRow('2026-01-15', 'Dana Menikah', idr('2.000.000,00'), 'financial_goal'),
    ledgerRow('2026-02-15', 'Dana Menikah', idr('2.000.000,00'), 'financial_goal'),
    ledgerRow('2026-03-15', 'Dana Menikah', idr('2.000.000,00'), 'financial_goal'),
    ledgerRow('2026-01-15', 'Dana Rumah', idr('1.000.000,00'), 'financial_goal'),
    ledgerRow('2026-03-15', 'Dana Rumah', idr('3.000.000,00'), 'financial_goal'),
    ledgerRow('2026-02-15', 'Tabungan', idr('500.000,00'), 'invest_savings'),
    // Money taken back out again, which no panel in the app used to subtract.
    ledgerRow('2026-03-15', 'Tabungan', idr('200.000,00'), 'from_asset'),
  ],
  [
    {
      name: 'Dana Menikah',
      cashflow: 'financial_goal',
      openingBalance: 0n,
      target: idr('50.000.000,00'),
      targetMonth: '2027-03',
    },
    {
      name: 'Dana Rumah',
      cashflow: 'financial_goal',
      openingBalance: idr('10.000.000,00'),
      target: idr('200.000.000,00'),
      targetMonth: null,
    },
    {
      name: 'Tabungan',
      cashflow: 'invest_savings',
      openingBalance: 0n,
      target: null,
      targetMonth: null,
    },
  ],
  { asOf: '2026-03' },
)

/*
  The same pots, planned from the other end: a monthly contribution rather than
  a deadline. Dana Menikah is a rate with no deadline at all, Dana Rumah is a
  share of income, and Tabungan has neither, which is the third state the row
  has to be able to say out loud.
*/
const FUNDS_PLANNED = reviewFunds(
  [
    ledgerRow('2026-01-15', 'Dana Menikah', idr('2.000.000,00'), 'financial_goal'),
    ledgerRow('2026-02-15', 'Dana Menikah', idr('2.000.000,00'), 'financial_goal'),
    ledgerRow('2026-03-15', 'Dana Rumah', idr('3.000.000,00'), 'financial_goal'),
  ],
  [
    {
      name: 'Dana Menikah',
      cashflow: 'financial_goal',
      openingBalance: 0n,
      target: idr('50.000.000,00'),
      targetMonth: null,
      plannedMonthly: idr('4.000.000,00'),
    },
    {
      name: 'Dana Rumah',
      cashflow: 'financial_goal',
      openingBalance: idr('10.000.000,00'),
      target: idr('200.000.000,00'),
      targetMonth: '2029-12',
      plannedShareBp: 2_000,
    },
    {
      name: 'Tabungan',
      cashflow: 'invest_savings',
      openingBalance: 0n,
      target: null,
      targetMonth: null,
    },
  ],
  { asOf: '2026-03', income: idr('10.000.000,00') },
)
const FUNDS_UNTOUCHED = reviewFunds(
  [],
  [
    {
      name: 'Dana Darurat',
      cashflow: 'invest_savings',
      openingBalance: 0n,
      target: null,
      targetMonth: null,
    },
    {
      name: 'Reksadana',
      cashflow: 'invest_savings',
      openingBalance: 0n,
      target: null,
      targetMonth: null,
    },
  ],
  { asOf: '2026-07' },
)


/** February 2026 exactly as the spreadsheet has it, receivable coming back and all. */
const FEBRUARY: MonthlyStatement = {
  saldoAwal: idr('3.398.413,00'),
  income: idr('8.171.629,00'),
  fromAsset: 0n,
  investSavings: 0n,
  bills: idr('2.690.151,00'),
  sinkingFund: 0n,
  financialGoals: 0n,
  debtPayment: 0n,
  spending: idr('3.830.737,00'),
  piutang: -idr('102.000,00'),
  sisaUang: idr('5.151.154,00'),
}

/**
 * Closing balances either side of a year boundary, ending on the three the
 * spreadsheet actually recorded for January to March 2026. February is the peak
 * and March is the low, which is the pair the chart has to call out.
 */
const BALANCES: MonthlySeries[] = (
  [
    ['2025-11', '4.010.000,00'],
    ['2025-12', '4.317.549,00'],
    ['2026-01', '3.398.413,00'],
    ['2026-02', '5.151.154,00'],
    ['2026-03', '2.450.825,00'],
  ] as const
).map(([month, closing]) => ({
  month,
  statement: { ...statement(0n, 0n), sisaUang: idr(closing) },
}))

/**
 * A wallet topped up for months and only reconciled at the end, which is what
 * the balance adjustments in the real ledger are: Rp1,4jt of GoPay payments
 * that no statement ever saw, booked in one go in March.
 */
const ADJUSTED: LedgerEntry[] = [
  ['2025-11', '400.000,00'],
  ['2025-12', '600.000,00'],
  ['2026-01', '200.000,00'],
  ['2026-02', '200.000,00'],
].map(([month, amount], index) => ({
  id: `topup-${index}`,
  occurredAt: new Date(`${month}-10T05:00:00.000Z`),
  description: 'Top up GoPay',
  amount: idr(amount),
  cashflow: 'transfer' as CashflowType,
  categoryId: null,
  fromAccountId: 'bank',
  toAccountId: 'gopay',
  source: 'manual' as const,
}))

ADJUSTED.push({
  id: 'adjust-gopay',
  occurredAt: new Date('2026-03-23T05:00:00.000Z'),
  description: 'Penyesuaian saldo GoPay',
  amount: idr('1.400.000,00'),
  cashflow: 'spending',
  categoryId: 'penyesuaian',
  fromAccountId: 'gopay',
  toAccountId: null,
  source: 'manual',
})

const RESTATED = restateBalances(
  BALANCES,
  ADJUSTED.map((entry) => ({
    ...entry,
    categoryName: entry.id === 'adjust-gopay' ? 'Penyesuaian Spending' : null,
  })),
)

/**
 * Twenty three months, the length of the household's real import.
 *
 * A dot every ten pixels is where markers start colliding with each other and
 * hiding the line they sit on, which is the case a five month fixture never
 * reaches. Walked deterministically rather than at random so a failure here is
 * the same failure tomorrow.
 */
const LONG_RUN: MonthlySeries[] = Array.from({ length: 23 }, (_, index) => {
  const year = 2024 + Math.floor((8 + index) / 12)
  const month = ((8 + index) % 12) + 1
  const climb = BigInt(index) * idr('900.000,00')
  const wobble = index % 3 === 0 ? idr('1.400.000,00') : 0n
  return {
    month: `${year}-${String(month).padStart(2, '0')}`,
    statement: { ...statement(0n, 0n), sisaUang: idr('4.000.000,00') + climb - wobble },
  }
})

/**
 * The failure that started this project: Jajan runs about Rp80 ribu a month and
 * one month reached Rp4,8 juta with nothing anywhere saying so. Bank charges sit
 * beside it as the control, moving by Rp9.200 and deserving no alarm at all.
 */
const CATEGORY_TRENDS = buildCategoryTrends([
  {
    month: '2026-01',
    byCategory: {
      Jajan: idr('80.500,00'),
      Belanja: idr('1.855.653,00'),
      'Biaya Bank': idr('36.500,00'),
    },
  },
  {
    month: '2026-02',
    byCategory: {
      Jajan: idr('92.000,00'),
      Belanja: idr('1.700.000,00'),
      'Biaya Bank': idr('36.500,00'),
    },
  },
  {
    month: '2026-03',
    byCategory: {
      Jajan: idr('4.801.400,00'),
      Belanja: idr('1.900.000,00'),
      'Biaya Bank': idr('45.700,00'),
      Kendaraan: idr('350.000,00'),
    },
  },
])

/** A month that ends overdrawn, so the axis has to hold both sides of zero. */
const OVERDRAWN: MonthlyStatement = {
  ...FEBRUARY,
  saldoAwal: idr('200.000,00'),
  income: idr('100.000,00'),
  bills: 0n,
  spending: idr('900.000,00'),
  piutang: 0n,
  sisaUang: -idr('600.000,00'),
}

/*
  March 2026 as it really was: Rp6,17jt earned against Rp8,29jt of spending and
  nothing set aside. The month the whole quality problem was found in, and the
  one every bound in every framework fails at once.
*/
const TIGHT_MONTH: FinancialSnapshot = {
  monthlyIncome: idr('6.172.514,00'),
  monthlyDebtService: 0n,
  monthlySavings: 0n,
  monthlyExpenses: idr('8.287.460,00'),
  liquidAssets: idr('3.980.551,31'),
  totalAssets: idr('3.980.551,31'),
  totalDebt: 0n,
}

const ROOMY: FinancialSnapshot = {
  monthlyIncome: idr('20.000.000,00'),
  monthlyDebtService: idr('2.000.000,00'),
  monthlySavings: idr('5.000.000,00'),
  monthlyExpenses: idr('11.000.000,00'),
  liquidAssets: idr('100.000.000,00'),
  totalAssets: idr('100.000.000,00'),
  totalDebt: idr('50.000.000,00'),
}

/*
  A real month put through the real pipeline, so the fixture cannot drift into a
  diagram the dashboard would never draw. Eight spending categories, two more
  than get drawn by name, so the folded tail and its way out both exist.
*/
const SPEND_NAMES = [
  'Makan/minum',
  'Transport',
  'Belanja',
  'Jajan',
  'Hiburan',
  'Kesehatan',
  'Bensin',
  'Dating',
]

const FLOW = buildFlow(
  {
    saldoAwal: idr('3.398.413,00'),
    income: idr('8.171.629,00'),
    fromAsset: 0n,
    investSavings: idr('500.000,00'),
    bills: idr('2.690.151,00'),
    sinkingFund: 0n,
    financialGoals: 0n,
    debtPayment: 0n,
    spending: idr('3.600.000,00'),
    piutang: 0n,
    sisaUang: idr('4.779.891,00'),
  },
  SPEND_NAMES.map((name, index) => ({
    id: `flow-${index}`,
    occurredAt: new Date('2026-02-10T05:00:00.000Z'),
    description: name,
    amount: idr(`${800 - index * 100}.000,00`),
    cashflow: 'spending' as CashflowType,
    categoryId: null,
    categoryName: name,
    fromAccountId: 'acc',
    toAccountId: null,
    source: 'manual' as const,
  })),
)

/*
  The planner's own panels, which had never been rendered here at all.

  Everything under src/components/chart was covered and everything under
  src/components/plan was not, so a whole page of the app had never been through
  axe. The first thing checking it found was a ten pixel label sitting at 3.9:1
  against its own selected row, in dark mode only.

  The callbacks are inert. A static render never calls them, and giving them
  behaviour would be testing React rather than the markup.
*/
const inert = () => undefined

const BUDGET_CATEGORIES: BudgetCategory[] = [
  { id: 'c-belanja', name: 'Belanja', cashflow: 'spending', icon: 'ShoppingBag', hue: 137 },
  { id: 'c-jajan', name: 'Jajan', cashflow: 'spending', icon: 'Cookie', hue: 40 },
  // Never spent on, which is a different thing from spending nothing.
  { id: 'c-lain', name: 'Other spending', cashflow: 'spending', icon: null, hue: null },
  { id: 'c-wifi', name: 'Wifi', cashflow: 'bills', icon: 'WifiHigh', hue: 210 },
  { id: 'c-kosan', name: 'Kosan', cashflow: 'bills', icon: 'House', hue: 280 },
]

const BUDGET_HISTORY: MonthCategoryTotals[] = [
  {
    month: '2026-05',
    byCategory: { 'c-belanja': idr('1.000.000,00'), 'c-jajan': idr('200.000,00') },
  },
  {
    month: '2026-06',
    byCategory: {
      'c-belanja': idr('1.200.000,00'),
      'c-jajan': idr('180.000,00'),
      'c-wifi': idr('300.000,00'),
    },
  },
  {
    month: '2026-07',
    byCategory: {
      'c-belanja': idr('1.500.000,00'),
      'c-jajan': idr('220.000,00'),
      'c-wifi': idr('300.000,00'),
    },
  },
]

const BUDGET_PLAN = buildBudgetPlan({
  period: '2026-07',
  previous: '2026-06',
  categories: BUDGET_CATEGORIES,
  history: BUDGET_HISTORY,
  // Belanja is over its budget; Kosan has one last month and none here, which
  // is what makes the copy button worth offering.
  saved: { 'c-belanja': idr('1.300.000,00'), 'c-wifi': idr('300.000,00') },
  previousSaved: { 'c-wifi': idr('300.000,00'), 'c-kosan': idr('1.800.000,00') },
  income: idr('6.000.000,00'),
  // Mid-month inside the edited period, so the pace marker and projections
  // render deterministically: day 15 of 31 in Jakarta.
  now: new Date('2026-07-15T05:00:00.000Z'),
})

// A household on its first month: no history to take a median from, and no
// spending recorded yet either.
const BUDGET_PLAN_EMPTY = buildBudgetPlan({
  period: '2026-01',
  previous: '2025-12',
  categories: BUDGET_CATEGORIES,
  history: [],
  saved: {},
  previousSaved: {},
  income: null,
  now: new Date('2026-01-10T05:00:00.000Z'),
})

// Saved budgets past the typical income, so the summary's static default
// state shows the over-commit callout with its triangle.
const BUDGET_PLAN_OVER = buildBudgetPlan({
  period: '2026-07',
  previous: '2026-06',
  categories: BUDGET_CATEGORIES,
  history: BUDGET_HISTORY,
  saved: { 'c-belanja': idr('5.000.000,00'), 'c-wifi': idr('2.500.000,00') },
  previousSaved: {},
  income: idr('6.000.000,00'),
  now: new Date('2026-07-15T05:00:00.000Z'),
})

/*
  A household whose ledger carries a yearly cost: road tax, paid twice, twelve
  months apart. The summary should price it per month without being told.
*/
const BUDGET_PLAN_PERIODIC = buildBudgetPlan({
  period: '2026-07',
  previous: '2026-06',
  categories: BUDGET_CATEGORIES,
  history: BUDGET_HISTORY,
  saved: { 'c-belanja': idr('1.300.000,00') },
  previousSaved: {},
  income: idr('6.000.000,00'),
  now: new Date('2026-07-15T05:00:00.000Z'),
  periodicHistory: [
    { month: '2025-07', byCategory: { 'c-pajak': idr('1.200.000,00') } },
    { month: '2026-01', byCategory: { 'c-belanja': idr('1.000.000,00') } },
    { month: '2026-07', byCategory: { 'c-pajak': idr('1.200.000,00') } },
  ],
  periodicNames: { 'c-pajak': 'Pajak Kendaraan', 'c-belanja': 'Belanja' },
})

/*
  Six months of one category with every carry state: under (a leftover to
  bring), over (a minus to take off), spending inside the leftover, a month
  with no budget, and the running month. Weekly: a standing figure from the
  third Monday, an exception on the fifth, and the running week.
*/
const CARRY_MONTHS = ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']
const CARRY_WEEKS = ['2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29', '2026-07-06', '2026-07-13']
const CARRY_SERIES = buildCarrySeries({
  categoryIds: ['c-kencan', 'c-jajan'],
  months: CARRY_MONTHS,
  weeks: CARRY_WEEKS,
  thisMonth: '2026-07',
  thisWeek: '2026-07-13',
  monthlyUsed: [
    { month: '2026-02', byCategory: { 'c-kencan': idr('900.000,00') } },
    { month: '2026-03', byCategory: { 'c-kencan': idr('1.700.000,00') } },
    { month: '2026-04', byCategory: { 'c-kencan': idr('1.300.000,00'), 'c-jajan': idr('80.000,00') } },
    { month: '2026-05', byCategory: { 'c-kencan': idr('400.000,00') } },
    { month: '2026-06', byCategory: { 'c-kencan': idr('1.000.000,00') } },
    { month: '2026-07', byCategory: { 'c-kencan': idr('1.300.000,00') } },
  ],
  weeklyUsed: [
    { month: '2026-06-22', byCategory: { 'c-kencan': idr('250.000,00') } },
    { month: '2026-06-29', byCategory: { 'c-kencan': idr('420.000,00') } },
    { month: '2026-07-06', byCategory: { 'c-kencan': idr('500.000,00') } },
    { month: '2026-07-13', byCategory: { 'c-kencan': idr('150.000,00') } },
  ],
  monthlyBudgets: [
    { period: '2026-02', categoryId: 'c-kencan', amount: idr('1.200.000,00') },
    { period: '2026-03', categoryId: 'c-kencan', amount: idr('1.200.000,00') },
    { period: '2026-04', categoryId: 'c-kencan', amount: idr('1.200.000,00') },
    { period: '2026-06', categoryId: 'c-kencan', amount: idr('1.200.000,00') },
    { period: '2026-07', categoryId: 'c-kencan', amount: idr('1.200.000,00') },
  ],
  weeklyBudgets: [
    { categoryId: 'c-kencan', weekStart: '2026-06-22', amount: idr('350.000,00'), ongoing: true },
    { categoryId: 'c-kencan', weekStart: '2026-07-06', amount: idr('600.000,00'), ongoing: false },
  ],
})
const CARRY_CATEGORIES = [
  { id: 'c-kencan', name: 'Kencan' },
  { id: 'c-jajan', name: 'Jajan' },
]

/*
  A year with every state the strip distinguishes: months over their budget,
  under it, spending with no budget, and no data at all.
*/
const BUDGET_YEAR = buildBudgetYear({
  periods: [
    '2025-08',
    '2025-09',
    '2025-10',
    '2025-11',
    '2025-12',
    '2026-01',
    '2026-02',
    '2026-03',
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
  ],
  history: [
    { month: '2026-02', byCategory: { 'c-belanja': idr('1.200.000,00') } },
    { month: '2026-03', byCategory: { 'c-belanja': idr('2.400.000,00'), 'c-wifi': idr('300.000,00') } },
    { month: '2026-05', byCategory: { 'c-belanja': idr('900.000,00') } },
    { month: '2026-06', byCategory: { 'c-belanja': idr('1.500.000,00') } },
    { month: '2026-07', byCategory: { 'c-belanja': idr('700.000,00') } },
  ],
  budgets: [
    { period: '2026-03', amount: idr('1.800.000,00') },
    { period: '2026-05', amount: idr('1.600.000,00') },
    { period: '2026-06', amount: idr('1.000.000,00') },
    { period: '2026-07', amount: idr('1.600.000,00') },
  ],
})

/*
  One statement row and one typed row. Which fields the form draws is decided
  from the source, and these are the two answers.
*/
/*
  A stand-in institution icon: a data URL, because the real ones are served
  from the database by /akun/[id]/logo and the fixture server has none. The
  CSP allows data: images, so this exercises the same <img> path.
*/
const FIXTURE_LOGO =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" fill="#00aed6"/><rect x="5" y="6" width="10" height="8" rx="2" fill="#fff"/></svg>')

const TABLE_ACCOUNTS = [
  { id: 'acc-mandiri', name: 'Bank Mandiri', kind: 'bank' as const },
  { id: 'acc-gopay', name: 'GoPay', kind: 'ewallet' as const },
]

const TABLE_CATEGORIES = [
  { id: 'cat-belanja', name: 'Belanja', cashflow: 'spending' as const, icon: 'ShoppingBag', hue: 137 },
  { id: 'cat-makan', name: 'Makan/minum', cashflow: 'spending' as const, icon: 'ForkKnife', hue: 40 },
  { id: 'cat-wifi', name: 'Wifi', cashflow: 'bills' as const, icon: 'WifiHigh', hue: 210 },
]

/*
  One option carries its kamus sentence and the others do not, so the edit form
  fixture draws both cases: the sentence for the category the row sits in, and
  silence for a category nobody has written one for.
*/
const SPLIT_OPTIONS = TABLE_CATEGORIES.map(({ id, name, cashflow }) => ({
  id,
  name,
  cashflow,
  parentId: null,
  description: id === 'cat-belanja' ? 'Barang yang dibeli, menurut jenis barangnya.' : null,
}))

function tableRow(
  id: string,
  description: string,
  amount: bigint,
  overrides: Partial<Parameters<typeof TransactionTable>[0]['rows'][number]> = {},
): Parameters<typeof TransactionTable>[0]['rows'][number] {
  return {
    id,
    occurredAt: new Date('2026-07-15T05:00:00.000Z'),
    description,
    amount,
    cashflow: 'spending',
    categoryId: 'cat-belanja',
    categoryName: 'Belanja',
    fromAccountId: 'acc-mandiri',
    toAccountId: null,
    source: 'xlsx',
    needsReview: false,
    isPassThrough: false,
    duplicateOf: null,
    splitOf: null,
    ...overrides,
  }
}

const TABLE_ROWS = [
  tableRow('tx-1', 'ALFAMART CIPUTAT', idr('150.000,00')),
  tableRow('tx-2', 'GOPAY TOPUP', idr('100.000,00'), {
    cashflow: 'transfer',
    categoryId: null,
    categoryName: null,
    toAccountId: 'acc-gopay',
  }),
  tableRow('tx-3', 'Belum dikategorikan', idr('45.000,00'), {
    categoryId: null,
    categoryName: null,
    needsReview: true,
  }),
  tableRow('tx-4', 'Titipan teman', idr('200.000,00'), { isPassThrough: true }),
  tableRow('tx-5', 'Bagian dari struk', idr('50.000,00'), { splitOf: 'tx-1' }),
  // An account that no lookup will find, which must not read as a blank cell.
  tableRow('tx-6', 'Dari akun yang hilang', idr('12.000,00'), { fromAccountId: 'acc-hilang' }),
  // A typed row, so the swipe tray's Hapus variant renders and gets measured.
  tableRow('tx-8', 'Parkir motor', idr('2.000,00'), { source: 'manual' }),
]

const BANK_ENTRY: EntryView = {
  id: 'tx-1',
  description: 'ALFAMART CIPUTAT',
  note: '',
  amount: '15000000',
  date: '2026-07-15',
  time: '12:00',
  cashflow: 'spending',
  categoryId: 'cat-belanja',
  accountId: 'acc-mandiri',
  fromAccountId: 'acc-mandiri',
  toAccountId: '',
  isPassThrough: false,
  editable: editableFields({ source: 'xlsx', cashflow: 'spending' }),
}

const MANUAL_ENTRY: EntryView = {
  ...BANK_ENTRY,
  id: 'tx-7',
  description: 'Kopi di warung',
  amount: '2500000',
  editable: editableFields({ source: 'manual', cashflow: 'spending' }),
}

const SETTINGS_ACCOUNTS: AccountView[] = [
  {
    id: 'acc-mandiri',
    name: 'Bank Mandiri',
    kind: 'bank',
    institution: 'Bank Mandiri',
    key: 'mandiri',
    openingBalance: '155257400',
    openingBalanceAt: '2026-01-01',
    ownIdentifiers: '081234567890\n+6281122334455',
    reference: '1230000000002',
    color: '#003d79',
    logoUrl: null,
    archived: false,
    usage: 1591,
  },
  {
    id: 'acc-cash',
    name: 'Cash',
    kind: 'cash',
    institution: '',
    key: 'cash',
    openingBalance: '0',
    openingBalanceAt: '',
    ownIdentifiers: '',
    reference: '',
    color: '',
    logoUrl: null,
    archived: false,
    usage: 42,
  },
  {
    id: 'acc-gopay',
    name: 'GoPay',
    kind: 'ewallet',
    institution: 'Gojek',
    key: 'gopay',
    openingBalance: '0',
    openingBalanceAt: '',
    ownIdentifiers: '',
    reference: '',
    color: '#00aed6',
    logoUrl: FIXTURE_LOGO,
    archived: false,
    usage: 18,
  },
  // Put away rather than deleted, which is the only thing this app ever does.
  {
    id: 'acc-ovo',
    name: 'OVO lama',
    kind: 'ewallet',
    institution: '',
    key: '',
    openingBalance: '0',
    openingBalanceAt: '',
    ownIdentifiers: '',
    reference: '',
    color: '#4c3494',
    logoUrl: null,
    archived: true,
    usage: 3,
  },
]

const SETTINGS_CATEGORIES: CategoryView[] = [
  { id: 'cat-gaji', name: 'Gaji', cashflow: 'income', parentId: '', icon: 'Briefcase', hue: '0', description: 'Gaji rutin dari pekerjaan utama.', billAmount: '', billDueDay: '', archived: false, usage: 24 },
  // A group and the two things inside it, so the indent and the "kelompok"
  // note are both drawn.
  { id: 'cat-makan-group', name: 'Makan & Minum', cashflow: 'spending', parentId: '', icon: 'ForkKnife', hue: '137', description: 'Semua yang masuk mulut.', billAmount: '', billDueDay: '', archived: false, usage: 0 },
  { id: 'cat-makan', name: 'Makan/minum', cashflow: 'spending', parentId: 'cat-makan-group', icon: 'ForkKnife', hue: '137', description: 'Makanan yang mengenyangkan sebagai makan utama.', billAmount: '', billDueDay: '', archived: false, usage: 612 },
  // Nothing filed under it yet, so its cashflow is still free to move. Also
  // the row with no kamus, so the blank case is drawn.
  { id: 'cat-kopi', name: 'Kopi', cashflow: 'spending', parentId: 'cat-makan-group', icon: '', hue: '', description: '', billAmount: '', billDueDay: '', archived: false, usage: 0 },
  { id: 'cat-wifi', name: 'Wifi', cashflow: 'bills', parentId: '', icon: 'WifiHigh', hue: '210', description: 'Internet rumah.', billAmount: '27195000', billDueDay: '5', archived: false, usage: 12 },
  { id: 'cat-tabungan', name: 'Tabungan', cashflow: 'invest_savings', parentId: '', icon: 'PiggyBank', hue: '300', description: 'Menyisihkan uang ke tabungan umum.', billAmount: '', billDueDay: '', archived: false, usage: 9 },
  { id: 'cat-tabungan-keluar', name: 'Tabungan', cashflow: 'from_asset', parentId: '', icon: 'PiggyBank', hue: '300', description: 'Mengambil kembali uang dari tabungan umum.', billAmount: '', billDueDay: '', archived: false, usage: 2 },
  { id: 'cat-lama', name: 'Langganan lama', cashflow: 'bills', parentId: '', icon: 'Receipt', hue: '', description: '', billAmount: '', billDueDay: '', archived: true, usage: 5 },
]

/*
  The four answers the whole planner is computed from. Saved and observed
  income differ on purpose: that pair is what the note under the field has to
  be able to say without either figure being mistaken for the other.
*/
const HOUSEHOLD = {
  income: idr('8.171.629,00'),
  onIncomeChange: inert,
  adults: 2,
  onAdultsChange: inert,
  childCount: 1,
  onChildCountChange: inert,
  irregular: true,
  onIrregularChange: inert,
  wantsZakat: false,
  onWantsZakatChange: inert,
  observedIncome: idr('7.500.000,00'),
  savedIncome: idr('8.171.629,00'),
  onVariantChange: inert,
  formId: 'rencana-simpan',
  pending: false,
  result: null,
  dirty: true,
}

const PROFILE: HouseholdProfile = { adults: 2, children: 1, debtServiceRatio: 0.18 }

const CHILD_PLANS: ChildPlan[] = [
  { label: 'Anak pertama', birthYear: 2027, track: 'negeri' },
  // Four years apart: past BKKBN's minimum and clear of every entry fee that
  // would otherwise land in the same year as another.
  { label: 'Anak kedua', birthYear: 2031, track: 'negeri' },
]

const LIFESTYLE = templateProfile('seimbang')

/*
  Every mark at once, which is the only way to see whether eleven cashflow
  chips are still legible against their own washes in both colour schemes. The
  contrast failures this corpus has caught were all small text on a wash.
*/
const MARKED_CATEGORIES: { name: string; cashflow: CashflowType }[] = [
  { name: 'Makan/minum', cashflow: 'spending' },
  { name: 'Belanja', cashflow: 'spending' },
  { name: 'Listrik', cashflow: 'bills' },
  { name: 'Gaji', cashflow: 'income' },
  { name: 'Dana Menikah', cashflow: 'financial_goal' },
]

const MARKS = (
  <div className="space-y-6">
    <section aria-labelledby="marks-arah">
      <h2 id="marks-arah" className="mb-2 text-subhead font-medium text-ink">
        Arah
      </h2>
      <ul className="flex flex-wrap gap-4 text-subhead text-ink">
        {(['in', 'out', 'neither'] as Direction[]).map((direction) => (
          <li key={direction} className="flex items-center gap-1.5">
            <DirectionMark direction={direction} />
            {DIRECTION_LABELS[direction]}
          </li>
        ))}
      </ul>
    </section>

    <section aria-labelledby="marks-cashflow">
      <h2 id="marks-cashflow" className="mb-2 text-subhead font-medium text-ink">
        Cashflow
      </h2>
      <ul className="flex flex-wrap gap-2">
        {CASHFLOW_TYPES.map((cashflow) => (
          <li key={cashflow}>
            <CashflowChip cashflow={cashflow} />
          </li>
        ))}
      </ul>
    </section>

    <section aria-labelledby="marks-kategori">
      <h2 id="marks-kategori" className="mb-2 text-subhead font-medium text-ink">
        Kategori
      </h2>
      <ul className="flex flex-wrap gap-4 text-subhead">
        {MARKED_CATEGORIES.map((category) => (
          <li key={category.name}>
            <CategoryMark
              name={category.name}
              cashflow={category.cashflow}
              icon={SEED_PALETTE[category.name].icon}
              hue={SEED_PALETTE[category.name].hue}
            />
          </li>
        ))}
        {/* A category the seed never heard of: hashed hue, cashflow icon. */}
        <li>
          <CategoryMark name="Kopi Sore" cashflow="spending" icon={null} hue={null} />
        </li>
      </ul>
    </section>

    <section aria-labelledby="marks-akun">
      <h2 id="marks-akun" className="mb-2 text-subhead font-medium text-ink">
        Akun
      </h2>
      <ul className="flex flex-wrap gap-4 text-subhead">
        {ACCOUNT_KINDS.map((kind) => (
          <li key={kind}>
            <AccountMark name={ACCOUNT_KIND_LABELS[kind]} kind={kind} />
          </li>
        ))}
      </ul>
    </section>
  </div>
)

/*
  A queue with the two shapes that used to be invisible: one counterparty that
  both takes money and gives it back, which has to be two decisions, and rows
  from two different accounts, which is half of remembering what a payment was.
*/
const idrText = (amount: string) => formatIdr(idr(amount))

const BALANCE_MOVEMENTS: AccountMovement[] = [
  {
    accountId: 'acc-mandiri',
    name: 'Bank Mandiri',
    opening: 0n,
    credit: idr('22.000.000,00'),
    debit: idr('17.818.332,00'),
    closing: idr('4.181.668,00'),
  },
  {
    accountId: 'acc-cash',
    name: 'Cash',
    opening: 0n,
    credit: idr('1.500.000,00'),
    debit: idr('1.320.000,00'),
    closing: idr('180.000,00'),
  },
  {
    accountId: 'acc-gopay',
    name: 'GoPay',
    opening: 0n,
    credit: idr('9.036.795,00'),
    debit: 0n,
    closing: idr('9.036.795,00'),
  },
  {
    accountId: 'acc-emoney',
    name: 'e-Money',
    opening: 0n,
    credit: idr('400.000,00'),
    debit: idr('355.000,00'),
    closing: idr('45.000,00'),
  },
]

const QUEUE_ACCOUNTS = [
  { id: 'acc-mandiri', name: 'Bank Mandiri', kind: 'bank' as const },
  { id: 'acc-gopay', name: 'GoPay', kind: 'ewallet' as const },
]

const QUEUE_CATEGORIES = [
  { id: 'cat-keluarga', name: 'Keluarga', cashflow: 'spending' as CashflowType, parentId: null },
  // A group and the two things inside it, so the dropdown is exercised with a
  // heading that is a category rather than a cashflow.
  { id: 'cat-makan-group', name: 'Makan & Minum', cashflow: 'spending' as CashflowType, parentId: null },
  {
    id: 'cat-makan',
    name: 'Makan/minum',
    cashflow: 'spending' as CashflowType,
    parentId: 'cat-makan-group',
  },
  {
    id: 'cat-kopi-snack',
    name: 'Kopi & Snack',
    cashflow: 'spending' as CashflowType,
    parentId: 'cat-makan-group',
  },
  { id: 'cat-wifi', name: 'Wifi', cashflow: 'bills' as CashflowType, parentId: null },
  { id: 'cat-gaji', name: 'Gaji', cashflow: 'income' as CashflowType, parentId: null },
  {
    id: 'cat-penyesuaian',
    name: 'Penyesuaian Income',
    cashflow: 'income' as CashflowType,
    parentId: null,
  },
]

let queueSeq = 0
function queueRow(
  description: string,
  amount: bigint,
  cashflow: CashflowType,
  when: string,
  accountId: string,
): UnconfirmedRow {
  queueSeq += 1
  const incoming = cashflow === 'income'
  return {
    id: `q${queueSeq}`,
    description,
    rawDescription: `Transfer ke BANK MANDIRI\n${description.toUpperCase()}\ncatatan`,
    amount,
    cashflow,
    categoryName: null,
    occurredAt: new Date(when),
    fromAccountId: incoming ? null : accountId,
    toAccountId: incoming ? accountId : null,
    source: 'xlsx',
    categoryLockedAt: null,
  }
}

const QUEUE_ROWS: UnconfirmedRow[] = [
  queueRow('ANIS RENGGANIS - arisan mei', idr('3.000.000,00'), 'spending', '2026-05-02T05:00:00.000Z', 'acc-mandiri'),
  queueRow('ANIS RENGGANIS - arisan juni', idr('3.000.000,00'), 'spending', '2026-06-02T05:00:00.000Z', 'acc-mandiri'),
  // The same counterparty paying back: a second group, and a second decision.
  queueRow('ANIS RENGGANIS - kembalian', idr('1.500.000,00'), 'income', '2026-07-04T05:00:00.000Z', 'acc-mandiri'),
  queueRow('KOPI KENANGAN', idr('42.000,00'), 'spending', '2026-07-11T03:00:00.000Z', 'acc-gopay'),
  queueRow('KOPI KENANGAN', idr('38.000,00'), 'spending', '2026-07-19T04:00:00.000Z', 'acc-gopay'),
  queueRow('INDOMARET AEROPOLIS', idr('126.500,00'), 'spending', '2026-08-01T06:00:00.000Z', 'acc-mandiri'),
]

const QUEUE_GROUPS = groupBySuggestion(QUEUE_ROWS)
const QUEUE_REMAINING = summariseQueue(QUEUE_ROWS.length, QUEUE_GROUPS)

/*
  One counterparty, thirty rows: large enough that `SingleRows` used to slice
  it down to 25 and stay quiet about the other five. Same pattern throughout
  so `groupBySuggestion` keeps them in a single group, which is the case that
  bug needed.
*/
const QUEUE_ROWS_PANJANG: UnconfirmedRow[] = Array.from({ length: 30 }, (_, index) =>
  queueRow(
    // suggestPattern keeps only the text before ' - ', so every row still
    // groups under the same counterparty despite the differing note.
    `TOKO SEJAHTERA JAYA - transaksi ${index + 1}`,
    idr('50.000,00') + BigInt(index) * idr('1.000,00'),
    'spending',
    `2026-07-${String((index % 28) + 1).padStart(2, '0')}T03:00:00.000Z`,
    'acc-mandiri',
  ),
)
const QUEUE_GROUPS_PANJANG = groupBySuggestion(QUEUE_ROWS_PANJANG)
const QUEUE_REMAINING_PANJANG = summariseQueue(QUEUE_ROWS_PANJANG.length, QUEUE_GROUPS_PANJANG)

/* Four accounts of four kinds, which is what the chips have to stay legible at. */
const CATAT_ACCOUNTS = [
  { id: 'acc-mandiri', name: 'Bank Mandiri', kind: 'bank' as const, color: '#003d79' },
  { id: 'acc-cash', name: 'Cash', kind: 'cash' as const },
  { id: 'acc-gopay', name: 'GoPay', kind: 'ewallet' as const, color: '#00aed6', logoUrl: FIXTURE_LOGO },
  { id: 'acc-emoney', name: 'e-Money', kind: 'emoney' as const, color: '#ffb700' },
]

const CATAT_CATEGORIES = [
  // A group with two things inside, which the server refuses to file under.
  { id: 'cat-makan-group', name: 'Makan & Minum', cashflow: 'spending' as CashflowType, parentId: null },
  { id: 'cat-makan', name: 'Makan/minum', cashflow: 'spending' as CashflowType, parentId: 'cat-makan-group' },
  { id: 'cat-jajan', name: 'Jajan', cashflow: 'spending' as CashflowType, parentId: 'cat-makan-group' },
  { id: 'cat-bensin', name: 'Bensin', cashflow: 'spending' as CashflowType, parentId: null },
  { id: 'cat-wifi', name: 'Wifi', cashflow: 'bills' as CashflowType, parentId: null },
  { id: 'cat-tabungan', name: 'Tabungan', cashflow: 'invest_savings' as CashflowType, parentId: null },
  { id: 'cat-gaji', name: 'Gaji', cashflow: 'income' as CashflowType, parentId: null },
  { id: 'cat-antar', name: 'Antar Account', cashflow: 'transfer' as CashflowType, parentId: null },
]

const BALANCE_ROWS: BalanceRow[] = [
  {
    accountId: 'acc-mandiri',
    name: 'Bank Mandiri',
    kind: 'bank',
    stalled: false,
    credit: idrText('9.912.000,00'),
    debit: idrText('8.002.215,00'),
    closing: idrText('4.181.668,00'),
    closingSen: idr('4.181.668,00').toString(),
    reconciled: true,
    today: '2026-08-22',
    entryKey: '00000000-0000-4000-8000-000000000010',
  },
  {
    // The wallet the dashboard warns about: topped up, never spent from.
    accountId: 'acc-gopay',
    name: 'GoPay',
    kind: 'ewallet',
    stalled: true,
    credit: idrText('9.036.795,00'),
    debit: idrText('0,00'),
    closing: idrText('9.036.795,00'),
    closingSen: idr('9.036.795,00').toString(),
    reconciled: false,
    today: '2026-08-22',
    entryKey: '00000000-0000-4000-8000-000000000011',
  },
]

const DUPLICATE_PAIRS: DuplicateView[] = [
  {
    manualId: '00000000-0000-4000-8000-000000000021',
    importedId: '00000000-0000-4000-8000-000000000022',
    drift: '2 hari',
    manual: {
      when: '10 Agu 2026 12:30:00',
      description: 'Makan siang Warung Bu Tini',
      amount: idrText('45.000,00'),
      categoryName: 'Makan/minum',
      note: 'patungan berdua',
      confirmed: true,
    },
    imported: {
      when: '12 Agu 2026 09:14:00',
      description: 'QRIS WARUNG BU TINI',
      amount: idrText('45.000,00'),
      categoryName: 'Belum berkategori',
      note: null,
      confirmed: false,
    },
    choice: null,
  },
  {
    manualId: '00000000-0000-4000-8000-000000000023',
    importedId: '00000000-0000-4000-8000-000000000024',
    drift: '5 jam',
    manual: {
      when: '15 Agu 2026 08:00:00',
      description: 'Bensin',
      amount: idrText('120.000,00'),
      categoryName: 'Bensin',
      note: null,
      confirmed: true,
    },
    imported: {
      when: '15 Agu 2026 13:02:00',
      description: 'KD20 MPM SPBU 34-152',
      amount: idrText('120.000,00'),
      categoryName: 'Bensin',
      note: null,
      confirmed: true,
    },
    choice: null,
  },
]

/* An import rule filed the bank row one way and the person typed it another. */
const DUPLICATE_CHOICE: DuplicateView = {
  manualId: '00000000-0000-4000-8000-000000000025',
  importedId: '00000000-0000-4000-8000-000000000026',
  drift: '2 menit',
  manual: {
    when: '9 Okt 2026 21:57:23',
    description: 'IDM QRIS LIVIN',
    amount: idrText('131.300,00'),
    categoryName: 'Jajan',
    note: 'Snack untuk teman-teman sebelum fun cooking.',
    confirmed: true,
  },
  imported: {
    when: '9 Okt 2026 21:59:21',
    description: 'IDM QRIS LIVIN',
    amount: idrText('131.300,00'),
    categoryName: 'Belanja Harian',
    note: null,
    confirmed: true,
  },
  choice: { manual: 'Jajan', imported: 'Belanja Harian' },
}

/*
  A month with every category the household actually uses, which is the picture
  the dashboard now draws: twenty spending names, four bills, a savings pot and
  a sinking fund with one category, because a destination holding one category
  is exactly what the single-drill version used to skip.
*/
const FULL_SPEND = [
  ['Makan/minum', '1.593.177,00'],
  ['Belanja', '2.225.031,00'],
  ['Other spending', '4.138.307,00'],
  ['Transport', '420.000,00'],
  ['Jajan', '380.000,00'],
  ['Bensin', '350.000,00'],
  ['Kesehatan', '310.000,00'],
  ['Hiburan', '295.000,00'],
  ['Keluarga', '280.000,00'],
  ['Rumah', '265.000,00'],
  ['Sedekah', '250.000,00'],
  ['Dating', '230.000,00'],
  ['Kendaraan', '215.000,00'],
  ['Edukasi', '200.000,00'],
  ['Hadiah', '185.000,00'],
  ['Skin & Body Care', '170.000,00'],
  ['Kosan', '155.000,00'],
  ['Internet', '140.000,00'],
  ['Penyesuaian Spending', '95.000,00'],
  ['Biaya Bank', '45.700,00'],
] as const

const FULL_BILLS = [
  ['Wifi', '271.950,00'],
  ['Listrik', '385.000,00'],
  ['Langganan Spotify', '104.900,00'],
  ['Langganan Youtube', '25.925,00'],
] as const

let fullSeq = 0
const fullRow = (name: string, amount: string, cashflow: CashflowType) => {
  fullSeq += 1
  return {
    id: `full-${fullSeq}`,
    occurredAt: new Date('2026-07-10T05:00:00.000Z'),
    description: name,
    amount: idr(amount),
    cashflow,
    categoryId: null,
    categoryName: name,
    fromAccountId: 'acc-mandiri',
    toAccountId: null,
    source: 'xlsx' as const,
  }
}

const FULL_ROWS = [
  ...FULL_SPEND.map(([name, amount]) => fullRow(name, amount, 'spending')),
  ...FULL_BILLS.map(([name, amount]) => fullRow(name, amount, 'bills')),
  fullRow('Tabungan', '1.000.000,00', 'invest_savings'),
  fullRow('Pajak Kendaraan', '500.000,00', 'sinking_fund'),
]

const sumOf = (cashflow: CashflowType) =>
  FULL_ROWS.filter((row) => row.cashflow === cashflow).reduce((sum, row) => sum + row.amount, 0n)

const FULL_STATEMENT: MonthlyStatement = {
  saldoAwal: idr('3.398.413,00'),
  income: idr('14.500.000,00'),
  fromAsset: 0n,
  investSavings: sumOf('invest_savings'),
  bills: sumOf('bills'),
  sinkingFund: sumOf('sinking_fund'),
  financialGoals: 0n,
  debtPayment: 0n,
  spending: sumOf('spending'),
  piutang: 0n,
  sisaUang: 0n,
}
FULL_STATEMENT.sisaUang =
  FULL_STATEMENT.saldoAwal +
  FULL_STATEMENT.income -
  FULL_STATEMENT.investSavings -
  FULL_STATEMENT.bills -
  FULL_STATEMENT.sinkingFund -
  FULL_STATEMENT.spending

const FULL_FLOW = buildFlow(FULL_STATEMENT, FULL_ROWS, {
  drill: 'all',
  namedLimit: null,
  hueOf: (name) => categoryHue({ name, hue: null }),
})

/* The month behind the cashflow chart's last column, so its detail has rows. */
const DETAIL_ROWS = [
  fullRow('Gaji', '9.300.000,00', 'income'),
  ...FULL_SPEND.slice(0, 5).map(([name, amount]) => fullRow(name, amount, 'spending')),
  {
    ...fullRow('Antar Account', '500.000,00', 'transfer'),
    toAccountId: 'acc-gopay',
  },
]

const SPARKS_MANY = buildCategoryTrends(
  [
    {
      month: '2026-05',
      byCategory: Object.fromEntries(FULL_SPEND.map(([name, amount]) => [name, idr(amount)])),
    },
    {
      month: '2026-06',
      byCategory: Object.fromEntries(
        FULL_SPEND.map(([name, amount]) => [name, idr(amount) + idr('20.000,00')]),
      ),
    },
    {
      month: '2026-07',
      byCategory: Object.fromEntries(FULL_SPEND.map(([name, amount]) => [name, idr(amount)])),
    },
  ],
  { top: 4 },
)

/*
  A ledger with two groups, so the report is exercised on the shape it was built
  for: a group that opens into several categories, and a category standing on
  its own.
*/
const REPORT_GROUPS = {
  'Kopi & Snack': 'Makan & Minum',
  'Makan/minum': 'Makan & Minum',
  Bensin: 'Transport',
  'Parkir & Tol': 'Transport',
}

let reportSeq = 0
const reportRow = (name: string, amount: string, description: string, cashflow: CashflowType) => {
  reportSeq += 1
  return {
    id: `rep-${reportSeq}`,
    occurredAt: new Date('2026-07-10T05:00:00.000Z'),
    description,
    amount: idr(amount),
    cashflow,
    categoryId: null,
    categoryName: name,
    fromAccountId: 'acc-mandiri',
    toAccountId: null,
    source: 'xlsx' as const,
  }
}

const REPORT_ROWS = [
  reportRow('Kopi & Snack', '120.000,00', 'Flash Coffee Aeropolis', 'spending'),
  reportRow('Kopi & Snack', '48.000,00', 'Flash Coffee Aeropolis - kopi susu', 'spending'),
  reportRow('Makan/minum', '234.000,00', 'Pondok Sate Tegal Ibu R', 'spending'),
  reportRow('Bensin', '400.000,00', 'SPBU 31.11802 Kalideres', 'spending'),
  reportRow('Bensin', '150.000,00', 'Shell Jatimekar 1 BKS', 'spending'),
  reportRow('Parkir & Tol', '36.000,00', 'LynkID', 'spending'),
  reportRow('Laundry', '85.000,00', 'Antar Jemput Laundry', 'spending'),
  reportRow('Gaji', '6.330.000,00', 'Handoko Afandy - Sal TUKK MitraPlus', 'income'),
]

/*
  The panel opens its largest move by default, so a static render shows one move
  already unfolded. That is what makes the rows, the rule that claimed each of
  them, and the per-row dropdown testable in a harness with no hydration.
*/
const TIDY_VIEW = {
  moves: [
    {
      key: 'Makan%2Fminum|cat-bensin',
      from: 'Makan/minum',
      to: 'Bensin',
      toCategoryId: 'cat-bensin',
      cashflow: 'spending' as CashflowType,
      icon: 'GasPump',
      hue: 60,
      count: 2,
      amount: 'Rp350.000',
      entries: [
        {
          id: 'q101',
          occurredAt: '12 Agu 2026',
          description: 'SPBU 31.11802 Kalideres',
          amount: 'Rp150.000',
          cashflow: 'spending' as CashflowType,
          pattern: 'spbu',
        },
        {
          id: 'q102',
          occurredAt: '09 Agu 2026',
          description: 'Shell Jatimekar',
          amount: 'Rp200.000',
          cashflow: 'spending' as CashflowType,
          pattern: 'shell',
        },
      ],
    },
    {
      key: 'Belanja|cat-listrik',
      from: 'Belanja',
      to: 'Listrik',
      toCategoryId: 'cat-listrik',
      cashflow: 'bills' as CashflowType,
      icon: 'Lightning',
      hue: 185,
      count: 1,
      amount: 'Rp200.000',
      entries: [
        {
          id: 'q103',
          occurredAt: '01 Agu 2026',
          description: 'Aeropolis Token Listrik',
          amount: 'Rp200.000',
          cashflow: 'bills' as CashflowType,
          pattern: 'token listrik',
        },
      ],
    },
    {
      key: 'Other%20spending|cat-laundry',
      from: 'Other spending',
      to: 'Laundry',
      toCategoryId: 'cat-laundry',
      cashflow: 'spending' as CashflowType,
      icon: 'WashingMachine',
      hue: 300,
      count: 1,
      amount: 'Rp45.000',
      entries: [
        {
          id: 'q104',
          occurredAt: '30 Jul 2026',
          description: 'Laundry Kiloan Tata',
          amount: 'Rp45.000',
          cashflow: 'spending' as CashflowType,
          pattern: 'laundry',
        },
      ],
    },
  ],
  count: 4,
  amount: 'Rp595.000',
  protectedCount: 310,
  heldCount: 4,
}

/** The pots a row may be redirected to, including the ones the moves point at. */
const TIDY_CATEGORIES = [
  ...QUEUE_CATEGORIES,
  { id: 'cat-bensin', name: 'Bensin', cashflow: 'spending' as CashflowType, parentId: null },
  { id: 'cat-listrik', name: 'Listrik', cashflow: 'bills' as CashflowType, parentId: null },
  { id: 'cat-laundry', name: 'Laundry', cashflow: 'spending' as CashflowType, parentId: null },
]

/** Places as the map page shows them, with the household's own merchants. */
const PLACES: PlacePoint[] = [
  {
    id: '00000000-0000-4000-8000-0000000000a1',
    pointId: '00000000-0000-4000-8000-0000000000a1',
    key: 'gandaria city xxidel 4416',
    period: null,
    validFrom: null,
    validTo: null,
    label: 'XXI Gandaria City',
    address: 'Gandaria City, Jalan Sultan Iskandar Muda, Kebayoran Lama, Jakarta Selatan',
    lat: -6.2443,
    lng: 106.7834,
    weights: { total: 1, visits: 0.25, average: 1 },
    total: 'Rp430.000',
    visits: 3,
    average: 'Rp143.333',
    topCategory: 'Dating',
    group: 'Sosial',
    hue: 263,
    span: '06 Jun 2026 sampai 02 Agu 2026',
    usualTime: 'malam',
    recent: [{ date: '02 Agu 2026', amount: 'Rp200.000', category: 'Dating' }],
  },
  {
    id: '00000000-0000-4000-8000-0000000000a2',
    pointId: '00000000-0000-4000-8000-0000000000a2',
    key: 'boga rasaa',
    period: 'sejak Mar 2026',
    validFrom: '2026-03-01',
    validTo: null,
    label: 'Boga Rasaa',
    address: null,
    lat: -6.2297,
    lng: 106.854,
    weights: { total: 0.69, visits: 1, average: 0.17 },
    total: 'Rp298.000',
    visits: 12,
    average: 'Rp24.833',
    topCategory: 'Makan/minum',
    group: 'Makan & Minum',
    hue: 20,
    span: '02 Mar 2026 sampai 24 Sep 2026',
    usualTime: 'siang',
    recent: [],
  },
]

const WAITING: WaitingMerchant[] = Array.from({ length: 18 }, (_, index) => ({
  key: `pedagang ${index}`,
  label: index === 0 ? 'AEROPOLIS TOKEN' : index === 1 ? 'SHELL JATIMEKAR 1 BKS' : `WARUNG NOMOR ${index}`,
  total: formatIdr(BigInt(200_000_000 - index * 9_000_000)),
  visits: 23 - index,
  last: '28 Sep 2026',
}))

/* More than one page of them, each with the address that opens its placing
   panel on the map, the way the page hands them over. */
const WAITING_LONG = Array.from({ length: 45 }, (_, index) => ({
  key: `warung ${index}`,
  label: index === 0 ? 'AEROPOLIS TOKEN' : `WARUNG NOMOR ${index}`,
  total: formatIdr(BigInt(90_000_000 - index * 1_500_000)),
  visits: 1 + (index % 4),
  last: '28 Sep 2026',
  href: `/peta?taruh=${encodeURIComponent(`warung ${index}`)}#atur`,
}))

const REPORT_SUMMARY = summarisePeriod(REPORT_ROWS, {}, REPORT_GROUPS)
const reportDrill = (change: Record<string, string>) =>
  `/laporan?${new URLSearchParams({ sumber: 'manual', cari: 'kopi', ...change })}#daftar`

export const FIXTURES = {
  marks: MARKS,
  'sankey-all': (
    <Sankey
      nodes={FULL_FLOW.nodes}
      links={FULL_FLOW.links}
      caption="Aliran uang 2026-07"
      id="alur-penuh"
      note={<FoldedCategories folded={FULL_FLOW.folded} into={FULL_FLOW.foldedInto} />}
    />
  ),
  'account-scope': (
    <AccountScope
      accounts={CATAT_ACCOUNTS}
      current="acc-gopay"
    />
  ),
  'category-sparks-many': (
    <CategorySparks review={SPARKS_MANY} caption="Tiap kategori sepanjang bulan-bulan terakhir" />
  ),
  'catat-entry': (
    <EntryForm
      accounts={CATAT_ACCOUNTS}
      categories={CATAT_CATEGORIES}
      defaults={{ date: '2026-08-22', time: '12:30' }}
      entryKey="00000000-0000-4000-8000-000000000000"
    />
  ),
  'catat-adjust': (
    <div className="space-y-6">
      {BALANCE_ROWS.map((row) => (
        <AdjustBalanceForm key={row.accountId} row={row} />
      ))}
    </div>
  ),
  'catat-duplicates': <DuplicatesPanel pairs={DUPLICATE_PAIRS} />,
  'catat-duplicates-pilih': <DuplicatesPanel pairs={[DUPLICATE_CHOICE]} />,
  'peta-tempat': (
    <PlaceTable
      points={PLACES}
      total={PLACES.length + 40}
      matched={null}
      moveHref={(point) => `/peta?taruh=${encodeURIComponent(point.key)}#atur`}
    />
  ),
  'peta-tempat-cari': (
    <PlaceTable points={PLACES.slice(0, 1)} total={PLACES.length} matched={1} moveHref={() => '/peta'} />
  ),
  'peta-tempat-kosong': <PlaceTable points={[]} total={0} matched={null} moveHref={() => '/peta'} />,
  'peta-tempat-daftar': (
    <PlaceList
      points={Array.from({ length: 45 }, (_, index) => {
        const base = PLACES[index % PLACES.length]
        const pointId = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
        return {
          ...base,
          id: pointId,
          pointId,
          key: `${base.key} ${index}`,
          label: index === 0 ? base.label : `${base.label} ${index}`,
          moveHref: `/peta?taruh=${encodeURIComponent(`${base.key} ${index}`)}#atur`,
        }
      })}
    />
  ),
  'peta-segmen': (
    <SegmentNav
      label="Bagian peta"
      current="tempat"
      segments={[
        { key: 'peta', label: 'Peta', href: '/peta?kategori=Bensin' },
        { key: 'menunggu', label: 'Menunggu', count: 168, href: '/peta?kategori=Bensin&bagian=menunggu' },
        { key: 'tempat', label: 'Tempat', count: 149, href: '/peta?kategori=Bensin&bagian=tempat' },
        { key: 'online', label: 'Online', href: '/peta?kategori=Bensin&bagian=online' },
      ]}
    />
  ),
  'pager-tengah': <Pager label="Halaman daftar tempat" page={8} pages={16} hrefFor={(page) => `/peta?bagian=tempat${page > 1 ? `&hal=${page}` : ''}`} />,
  'pager-awal': <Pager label="Halaman daftar tempat" page={1} pages={3} hrefFor={(page) => `/peta?bagian=tempat${page > 1 ? `&hal=${page}` : ''}`} />,
  'pager-satu': <Pager label="Halaman daftar tempat" page={1} pages={1} hrefFor={() => '/peta'} />,
  'peta-online': (
    <OnlineList
      report={summariseOnline(
        (
          [
            ['Tokopedia', 'Pembayaran Tokopedia', 29_818_700_00n],
            ['Shopee Indonesia', 'Pembayaran Shopee Indonesia', 27_657_916_00n],
            ['Google Work', 'Transaksi e-Commerce', 1_222_116_00n],
            ['CURSOR, AI', 'Transaksi e-Commerce', 1_396_744_00n],
            ['Midtrans', 'Pembayaran Midtrans', 1_107_570_00n],
            ['MVA Close', 'Pembayaran MVA Close', 108_000_00n],
            ...Array.from({ length: 10 }, (_, index) => [`Toko Online ${index}`, `Pembayaran Toko Online ${index}`, BigInt(50_000_00 - index)] as const),
          ] as const
        ).map(([description, via, amount], index) => ({
          id: `online-${index}`,
          description,
          rawDescription: `${via}
${description}`,
          amount,
          cashflow: 'spending' as CashflowType,
          occurredAt: new Date('2026-08-10T05:00:00Z'),
          categoryName: 'Belanja Online',
          source: 'xlsx' as const,
        })),
      )}
    />
  ),
  'peta-antrean': (
    <QueueCard next={WAITING[0]} remaining={WAITING.length} mapped={6} placing={null} onPlace={() => {}} onSkip={() => {}} />
  ),
  'peta-antrean-habis': (
    <QueueCard next={null} remaining={0} mapped={100} placing={null} onPlace={() => {}} onSkip={() => {}} />
  ),
  ringkasan: (
    <SummaryView
      data={{
        report: summariseMonths(
          (
            [
              ['income', 'Gaji', 630_000_000n, '2026-07-27'],
              ['income', 'Gaji', 612_000_000n, '2026-08-27'],
              ['income', 'Gaji', 667_000_000n, '2026-09-28'],
              ['income', 'Freelance', 50_000_000n, '2026-08-17'],
              ['income', 'Bonus Naturally Plus', 55_500_000n, '2026-09-24'],
              ['income', 'Penggantian Keluarga', 30_400_000n, '2026-08-30'],
              ['income', 'Transfer Keluarga', 30_000_000n, '2026-08-16'],
              ['income', 'Jual Barang', 140_000_000n, '2026-07-07'],
              ['spending', 'Kos & Sewa', 150_000_000n, '2026-07-01'],
              ['spending', 'Kos & Sewa', 150_000_000n, '2026-08-02'],
              ['spending', 'Kos & Sewa', 150_000_000n, '2026-09-02'],
              ['spending', 'Dating', 158_144_800n, '2026-08-02'],
              ['spending', 'Belanja Online', 189_358_900n, '2026-08-30'],
              ['spending', 'Makan/minum', 76_336_300n, '2026-08-15'],
              ['spending', 'Bensin', 51_697_700n, '2026-08-14'],
              ['bills', 'Langganan AI', 88_819_500n, '2026-08-29'],
              ['spending', 'Listrik', 20_350_000n, '2026-09-07'],
              ['spending', 'Keluarga', 20_000_000n, '2026-07-12'],
              ['spending', 'Pajak & STNK', 72_750_000n, '2026-07-14'],
              ['receivable_new', 'Piutang', 125_000_000n, '2026-08-05'],
            ] as const
          ).map(([cashflow, categoryName, amount, day], index) => ({
            id: `r${index}`,
            occurredAt: new Date(`${day}T05:00:00Z`),
            description: categoryName,
            amount,
            cashflow: cashflow as CashflowType,
            categoryId: null,
            fromAccountId: null,
            toAccountId: null,
            source: 'xlsx' as const,
            categoryName,
          })),
          ['2026-07', '2026-08', '2026-09'],
        ),
        pots: [
          { name: 'Dana Darurat', saved: 0n },
          { name: 'Dana Menikah', saved: 0n },
          { name: 'Tabungan', saved: 0n },
        ],
        potsTotal: 0n,
        note: 'Mulai Okt: nabung 1 jt/bln.\nDana darurat 2 bulan dulu, lalu nikah.',
        end: '2026-09',
        choices: ['2026-09', '2026-08'],
      }}
    />
  ),
  'peta-legenda': (
    <GroupLegend
      groups={[
        { name: 'Makan & Minum', hue: 20, places: 14 },
        { name: 'Transport', hue: 283, places: 9 },
        { name: 'Sosial', hue: 263, places: 7 },
        { name: 'Rumah', hue: 210, places: 3 },
        { name: 'Belanja', hue: 158, places: 2 },
      ]}
      hidden={['Rumah']}
      onToggle={() => {}}
      onShowAll={() => {}}
      glow="groups"
      onGlow={() => {}}
    />
  ),
  'peta-menunggu': <WaitingList waiting={WAITING_LONG} />,
  'peta-menaruh': (
    <PlacingPanel
      merchantKey="laundry kak"
      locationId={null}
      validFrom={null}
      validTo={null}
      query="LAUNDRY KAK"
      pending={{ lat: -6.2061, lng: 106.7359, address: null, source: 'manual' }}
      label="Laundry Kak"
      onLabel={() => {}}
      onChoose={() => {}}
      onDone={() => {}}
    />
  ),
  balances: (
    <Balances
      movements={BALANCE_MOVEMENTS}
      reconciliation={{
        accountId: 'acc-mandiri',
        ok: true,
        computed: idr('4.181.668,00'),
        printed: idr('4.181.668,00'),
        difference: 0n,
      }}
      stalled={[{ ...BALANCE_MOVEMENTS[2], stranded: idr('9.036.795,00') }]}
      statementDate={new Date('2026-07-31T17:00:00.000Z')}
      accounts={BALANCE_MOVEMENTS.map((movement, index) => ({
        id: movement.accountId,
        kind: (['bank', 'cash', 'ewallet', 'emoney'] as const)[index],
      }))}
      today="2026-08-22"
      entryKeys={Object.fromEntries(
        BALANCE_MOVEMENTS.map((movement, index) => [
          movement.accountId,
          `00000000-0000-4000-8000-00000000003${index}`,
        ]),
      )}
    />
  ),
  'review-queue': (
    <ReviewQueue
      groups={QUEUE_GROUPS}
      categories={QUEUE_CATEGORIES}
      accounts={QUEUE_ACCOUNTS}
      remaining={QUEUE_REMAINING}
      options={{ urut: 'nominal', kelompok: 'lawan' }}
    />
  ),
  'review-queue-bulan': (
    <div className="space-y-5">
      <QueueControls options={{ urut: 'waktu', kelompok: 'bulan' }} />
      <ReviewQueue
        groups={groupBySuggestion(QUEUE_ROWS, [], { by: 'month', order: 'time' })}
        categories={QUEUE_CATEGORIES}
        accounts={QUEUE_ACCOUNTS}
        remaining={QUEUE_REMAINING}
        options={{ urut: 'waktu', kelompok: 'bulan' }}
      />
    </div>
  ),
  // A single group past the point SingleRows used to truncate at 25: every
  // row has to render, and the count in the disclosure has to match.
  'review-queue-panjang': (
    <ReviewQueue
      groups={QUEUE_GROUPS_PANJANG}
      categories={QUEUE_CATEGORIES}
      accounts={QUEUE_ACCOUNTS}
      remaining={QUEUE_REMAINING_PANJANG}
      options={{ urut: 'nominal', kelompok: 'lawan' }}
    />
  ),
  // A statement's write stopped mid-way, the message import-form.tsx renders
  // when `importStatement` returns instead of throwing.
  'impor-laporan-gagal': (
    <ImportForm
      initialReport={
        {
          ok: false,
          message: 'Impor berhenti saat menyimpan.',
          detail:
            'Sebagian transaksi mungkin sudah tersimpan. Mengunggah berkas yang sama lagi aman: baris yang sudah masuk tidak akan digandakan.',
        } satisfies ImportReport
      }
    />
  ),
  // A password-protected statement, as Mandiri sends from August 2026: the
  // form asks for the password under the same file.
  'impor-minta-kata-sandi': (
    <ImportForm
      initialReport={
        {
          ok: false,
          needsPassword: true,
          filename: 'e-Statement_01 Agu 2026-31 Agu 2026.xlsx',
          message: 'Berkas ini dikunci kata sandi.',
          detail:
            'Ketik kata sandi e-Statement-nya, lalu impor lagi. Kata sandinya hanya dipakai untuk membuka berkas ini di server, lalu dibuang. Tidak disimpan dan tidak dicatat.',
        } satisfies ImportReport
      }
    />
  ),
  'impor-laporan-sukses': (
    <ImportForm
      initialReport={
        {
          ok: true,
          filename: 'e-Statement_XXXXXXXXX4257_01 Jul 2026-31 Jul 2026.xlsx',
          message: '42 transaksi masuk, dan saldonya cocok sampai ke sen terakhir.',
          period: { start: '2026-07-01', end: '2026-07-31' },
          inserted: 42,
          duplicates: 0,
          needsReview: 6,
          openingBalance: 'Rp1.000.000',
          closingBalance: 'Rp1.149.000',
        } satisfies ImportReport
      }
    />
  ),
  bills: <BillsPanel review={BILLS} />,
  'bills-untouched': <BillsPanel review={BILLS_UNTOUCHED} />,
  receivables: <ReceivablesPanel review={RECEIVABLES} />,
  cashflow: (
    <CashflowChart
      series={SERIES}
      entries={DETAIL_ROWS}
      look={(name) => ({ hue: categoryHue({ name, hue: null }), icon: null })}
    />
  ),
  // Mid-month, a set budget, one envelope over: the home screen's first answer.
  kokpit: (
    <KokpitPanel
      kokpit={buildKokpit(
        '2026-07',
        MANUAL_REVIEW.totalBudget,
        MANUAL_REVIEW.totalActual,
        new Date('2026-07-15T05:00:00Z'),
      )}
      review={MANUAL_REVIEW}
      hueOf={(name) => categoryHue({ name, hue: null })}
      moreHref="/anggaran?bulan=2026-07"
      limit={2}
    />
  ),
  'kokpit-lewat': (
    <KokpitPanel
      kokpit={buildKokpit('2026-07', OVERCOMMITTED.totalBudget, idr('9.000.000,00'), new Date('2026-07-15T05:00:00Z'))}
      review={OVERCOMMITTED}
      hueOf={(name) => categoryHue({ name, hue: null })}
      moreHref="/anggaran?bulan=2026-07"
    />
  ),
  'kokpit-kosong': (
    <KokpitPanel
      kokpit={buildKokpit('2026-07', 0n, 0n, new Date('2026-07-15T05:00:00Z'))}
      review={reviewBudget('2026-07', {}, {}, 'manual')}
      hueOf={() => 0}
      moreHref="/anggaran?bulan=2026-07"
    />
  ),
  'budget-derived': <BudgetBullet review={DERIVED_REVIEW} caption="Per kategori" />,
  'budget-manual': (
    <BudgetBullet review={MANUAL_REVIEW} caption="Per kategori" income={idr('6.000.000,00')} />
  ),
  'budget-overcommitted': (
    <BudgetBullet review={OVERCOMMITTED} caption="Per kategori" income={idr('6.000.000,00')} />
  ),
  stats: (
    // Through the carousel, the way the dashboard mounts them, so the deck's
    // geometry and its pannable ownership face the phone suite.
    <StatCarousel>
      <Stat
        label="Pemasukan"
        sen={idr('8.171.629,00')}
        previous={idr('6.587.500,00')}
        previousLabel="2026-01"
      />
      <Stat
        label="Pengeluaran"
        sen={idr('3.830.737,00')}
        previous={idr('4.324.411,00')}
        previousLabel="2026-01"
      />
      {/* Unchanged from one month to the next, which is a third thing to say
          and not a rise of nothing. */}
      <Stat label="Tagihan" sen={idr('2.690.151,00')} previous={idr('2.690.151,00')} />
      {/* No earlier month at all, on the first month a household records. */}
      <Stat label="Sisa uang" sen={idr('5.151.154,00')} emphasis />
    </StatCarousel>
  ),
  waterfall: <Waterfall statement={FEBRUARY} caption="Sisa uang Februari" />,
  'balance-trend': <BalanceTrend series={BALANCES} caption="Saldo di akhir tiap bulan" />,
  'balance-trend-long': <BalanceTrend series={LONG_RUN} caption="Saldo dua tahun" />,
  // The same months with the March correction spread back over the top-ups it
  // paid for. Rendered without hydration, so what is measured here is the
  // recorded view the switch opens on.
  'balance-restated': (
    <BalanceSwitch
      recorded={<BalanceTrend series={BALANCES} caption="Saldo di akhir tiap bulan" />}
      restated={<BalanceTrend series={RESTATED.series} caption="Saldo di akhir tiap bulan" />}
      note="Penyesuaian saldo Rp1,4jt dibukukan sekaligus di Mar '26."
    />
  ),
  'balance-trend-restated': (
    <BalanceTrend series={RESTATED.series} caption="Saldo di akhir tiap bulan" />
  ),
  funds: (
    <FundsPanel
      review={FUNDS}
      idOf={(fund) => `id-${fund.name}`}
      income={idr('10.000.000,00')}
      asOf="2026-03"
      caption="Targetnya satu-satunya angka di halaman ini yang diketik sendiri."
    />
  ),
  // Pots aimed from the other end: what goes in each month, and when that
  // lands. One of them says it as a share of income instead.
  'funds-planned': (
    <FundsPanel
      review={FUNDS_PLANNED}
      idOf={(fund) => `id-${fund.name}`}
      income={idr('10.000.000,00')}
      asOf="2026-03"
      caption="Targetnya satu-satunya angka di halaman ini yang diketik sendiri."
    />
  ),
  // The state a household is actually in on arrival: every pot set up, not one
  // of them ever fed. Seven rows of Rp0 and no way out is a dead end.
  'funds-untouched': (
    <FundsPanel
      review={FUNDS_UNTOUCHED}
      idOf={(fund) => `id-${fund.name}`}
      income={0n}
      asOf="2026-07"
      caption="Targetnya satu-satunya angka di halaman ini yang diketik sendiri."
    />
  ),
  'category-sparks': (
    <CategorySparks review={CATEGORY_TRENDS} caption="Tiap kategori sepanjang bulan terakhir" />
  ),
  'waterfall-overdrawn': <Waterfall statement={OVERDRAWN} caption="Bulan yang berakhir minus" />,
  crunch: <CrunchTimeline projection={FAMILY} caption="Biaya anak" />,
  // The same chart with its markers, so axe sees the sliders and the geometry
  // check sees whether they landed on their columns.
  'crunch-interactive': (
    <CrunchTimeline
      projection={FAMILY}
      caption="Biaya anak"
      onBirthYearChange={() => undefined}
    />
  ),
  sankey: (
    <Sankey
      caption="Ke mana uangnya"
      nodes={[
        { id: 'in', label: 'Masuk', column: 0, tone: 'income' },
        { id: 'spend', label: 'Pengeluaran', column: 1, tone: 'spend' },
        { id: 'fee', label: 'Biaya Bank', column: 1, tone: 'warn' },
        { id: 'left', label: 'Sisa', column: 1, tone: 'neutral' },
      ]}
      links={[
        { source: 'in', target: 'spend', value: idr('8.002.215,00') },
        { source: 'in', target: 'fee', value: idr('45.700,00') },
        { source: 'in', target: 'left', value: idr('1.900.000,00') },
      ]}
    />
  ),
  // Half a milliard over a decade, the panel's own default, with the marker.
  glidepath: (
    <GoalGlidepath
      {...goal(idr('500.000.000,00'), 10)}
      onYearsChange={() => undefined}
      caption="Jalan ke targetnya"
    />
  ),
  // Forty years, where the return does most of the work and money left alone
  // never gets there at all. The chart has to say so rather than draw nothing.
  'glidepath-patient': (
    <GoalGlidepath {...goal(idr('500.000.000,00'), 40)} caption="Jangka terpanjang" />
  ),
  // Two years, which is below the narrowest axis the chart will draw, and where
  // the two arrivals sit close enough to collide.
  'glidepath-soon': (
    <GoalGlidepath
      {...goal(idr('35.000.000,00'), 2)}
      onYearsChange={() => undefined}
      caption="Tujuan dekat"
    />
  ),
  // Already paid for, so there is no instalment and no second arrival.
  'glidepath-covered': (
    <GoalGlidepath
      {...goal(idr('35.000.000,00'), 5, idr('40.000.000,00'))}
      caption="Sudah tertutup"
    />
  ),
  // Every bound missed at once, on the household's own worst real month.
  adherence: (
    <AdherenceBullet
      adherence={assessAdherence(TIGHT_MONTH, '50-30-20')}
      observedIncome={TIGHT_MONTH.monthlyIncome}
      caption="Anjurannya dibandingkan dengan yang sebenarnya terjadi"
    />
  ),
  // Inside every bound, and with instalments readable on their own because OJK
  // is one of the frameworks that lets them be.
  'adherence-healthy': (
    <AdherenceBullet
      adherence={assessAdherence(ROOMY, 'ojk-10-20-30-40')}
      observedIncome={ROOMY.monthlyIncome}
      caption="Anjurannya dibandingkan dengan yang sebenarnya terjadi"
    />
  ),
  // Run against an income somebody typed rather than one the ledger saw, which
  // has to be said out loud or the verdict flatters a salary that does not exist.
  'adherence-hypothetical': (
    <AdherenceBullet
      adherence={assessAdherence({ ...TIGHT_MONTH, monthlyIncome: idr('30.000.000,00') }, '50-30-20')}
      observedIncome={TIGHT_MONTH.monthlyIncome}
      caption="Anjurannya dibandingkan dengan yang sebenarnya terjadi"
    />
  ),
  // The same diagram the dashboard draws, folded tail and all, so the way out
  // of that tail is exercised rather than only the picture.
  'sankey-real': (
    <Sankey
      nodes={FLOW.nodes}
      links={FLOW.links}
      caption="Aliran uang 2026-02"
      note={<FoldedCategories folded={FLOW.folded} into={FLOW.foldedInto} />}
    />
  ),
  // The framework picker, and the household measured against whatever it picks.
  'plan-allocation': (
    <AllocationPanel
      income={ROOMY.monthlyIncome}
      frameworkId="ojk-10-20-30-40"
      onFrameworkChange={inert}
      profile={PROFILE}
      snapshot={ROOMY}
      observedIncome={ROOMY.monthlyIncome}
    />
  ),
  // Five ratios against their OJK thresholds. Both months, because the failing
  // verdicts and the healthy ones are drawn in different colours.
  'plan-ratios': <RatioPanel snapshot={TIGHT_MONTH} />,
  'plan-ratios-healthy': <RatioPanel snapshot={ROOMY} />,
  // Two children, which is what draws the selected spacing row: the state that
  // carried the contrast failure and that nothing had ever rendered.
  'plan-children': (
    <ChildrenPanel
      plans={CHILD_PLANS}
      onPlansChange={inert}
      track="negeri"
      onTrackChange={inert}
      currentYear={2026}
    />
  ),
  'plan-gap': (
    <GapPanel
      currentProfile={LIFESTYLE}
      currentIncome={ROOMY.monthlyIncome}
      targetTier="nyaman"
      onTargetTierChange={inert}
      targetSavings={(ROOMY.monthlyIncome * 20n) / 100n}
      onTargetSavingsChange={inert}
      adults={2}
      childCount={1}
      currentYear={2026}
    />
  ),
  'plan-goals': (
    <GoalsPanel
      monthlyExpenses={LIFESTYLE.total}
      profile={PROFILE}
      currentYear={2026}
      target={idr('500.000.000,00')}
      onTargetChange={inert}
      years={10}
      onYearsChange={inert}
      saved={0n}
      onSavedChange={inert}
      hajjMonthly={idr('1.000.000,00')}
      onHajjMonthlyChange={inert}
    />
  ),
  // The block as it sits in the page, and as it rides in the dock once the
  // page has scrolled past it. The form it submits to lives outside it, which
  // is why every one of these carries an empty one.
  'plan-household-full': (
    <>
      <form id="rencana-simpan" />
      <HouseholdInputs {...HOUSEHOLD} variant="full" />
    </>
  ),
  'plan-household-compact': (
    <>
      <form id="rencana-simpan" />
      <HouseholdInputs {...HOUSEHOLD} variant="compact" />
    </>
  ),
  'plan-household-minimised': (
    <>
      <form id="rencana-simpan" />
      <HouseholdInputs {...HOUSEHOLD} variant="minimised" />
    </>
  ),
  // Four accounts, one of them archived, so the row that keeps its place in the
  // list and the row that does not are both drawn.
  'budget-table': <BudgetTable plan={BUDGET_PLAN} />,
  'budget-table-empty': <BudgetTable plan={BUDGET_PLAN_EMPTY} />,
  'budget-table-overcommitted': <BudgetTable plan={BUDGET_PLAN_OVER} />,
  'budget-table-periodic': <BudgetTable plan={BUDGET_PLAN_PERIODIC} />,
  'budget-year': <YearStrip view={BUDGET_YEAR} />,
  'budget-carry': (
    <CarryChart
      categories={CARRY_CATEGORIES}
      series={CARRY_SERIES}
      initialCategory="c-kencan"
      initialPer="bulan"
      initialPolicy="bawa"
    />
  ),
  'budget-carry-weekly': (
    <CarryChart
      categories={CARRY_CATEGORIES}
      series={CARRY_SERIES}
      initialCategory="c-kencan"
      initialPer="minggu"
      initialPolicy="tabung"
    />
  ),
  'budget-carry-empty': (
    <CarryChart
      categories={CARRY_CATEGORIES}
      series={CARRY_SERIES}
      initialCategory="c-jajan"
      initialPer="minggu"
      initialPolicy="bawa"
    />
  ),
  'transaction-table': (
    <TransactionTable
      rows={TABLE_ROWS}
      accounts={TABLE_ACCOUNTS}
      categories={TABLE_CATEGORIES}
      caption="Transaksi terakhir"
      emptyText="Belum ada transaksi tercatat."
    />
  ),
  // A statement row: the category can move, the figure cannot.
  'transaksi-edit-xlsx': (
    <EditEntryForm entry={BANK_ENTRY} categories={SPLIT_OPTIONS} accounts={TABLE_ACCOUNTS} />
  ),
  'transaksi-edit-manual': (
    <EditEntryForm entry={MANUAL_ENTRY} categories={SPLIT_OPTIONS} accounts={TABLE_ACCOUNTS} />
  ),
  'transaksi-split': <SplitForm id="tx-1" amount="15000000" categories={SPLIT_OPTIONS} />,
  'settings-accounts': <AccountsPanel accounts={SETTINGS_ACCOUNTS} />,
  'settings-account-form': <AccountForm account={SETTINGS_ACCOUNTS[0]} />,
  'settings-categories': <CategoriesPanel categories={SETTINGS_CATEGORIES} />,
  'settings-categories-income': <CategoriesPanel categories={SETTINGS_CATEGORIES} cashflow="income" />,
  'settings-categories-tabungan': <CategoriesPanel categories={SETTINGS_CATEGORIES} cashflow="invest_savings" />,
  'settings-categories-asal': <CategoriesPanel categories={SETTINGS_CATEGORIES} cashflow="from_asset" />,
  // A category nothing has been filed under yet, so the cashflow is still open,
  // beside one where it is locked.
  'settings-category-form': (
    <CategoryForm
      category={SETTINGS_CATEGORIES.find((row) => row.id === 'cat-kopi')!}
      siblings={SETTINGS_CATEGORIES}
    />
  ),
  'settings-category-form-locked': (
    <CategoryForm
      category={SETTINGS_CATEGORIES.find((row) => row.id === 'cat-wifi')!}
      siblings={SETTINGS_CATEGORIES}
    />
  ),
  'plan-index': (
    <SegmentNav
      label="Bagian rencana"
      current="alokasi"
      onSelect={() => {}}
      segments={[
        { key: 'alokasi', label: 'Alokasi', href: '/rencana' },
        { key: 'kesehatan', label: 'Kesehatan', href: '/rencana?bagian=kesehatan' },
        { key: 'anak', label: 'Anak', href: '/rencana?bagian=anak' },
        { key: 'gap', label: 'Gaya hidup', href: '/rencana?bagian=gap' },
        { key: 'tujuan', label: 'Tujuan', href: '/rencana?bagian=tujuan' },
      ]}
    />
  ),
  'tinjau-rapikan': <TidyPanel view={TIDY_VIEW} categories={TIDY_CATEGORIES} />,
  // Long descriptions and a duplicate flag, because those are what push the
  // row past the width of a phone.
  'catat-terakhir': (
    <RecentEntries
      rows={[
        {
          id: 'ent-1',
          when: '15 Jul 2026',
          description: 'Makan siang Warung Bu Tini depan kantor',
          categoryName: 'Makan/minum',
          account: 'Dompet tunai',
          amount: idrText('35.000,00'),
          direction: 'out',
          duplicateSuspected: true,
        },
        {
          id: 'ent-2',
          when: '14 Jul 2026',
          description: 'Parkir',
          categoryName: 'Transport',
          account: 'Dompet tunai',
          amount: idrText('5.000,00'),
          direction: 'out',
          duplicateSuspected: false,
        },
        {
          id: 'ent-3',
          when: '13 Jul 2026',
          description: 'Uang kembalian dari Ibu',
          categoryName: 'Other Income',
          account: 'Dompet tunai',
          amount: idrText('150.000,00'),
          direction: 'in',
          duplicateSuspected: false,
        },
      ]}
      // More typed than shown, so the link to the rest of them renders.
      total={42}
    />
  ),

  'laporan-per-kategori': (
    <div className="space-y-6">
      <PeriodReport
        summary={REPORT_SUMMARY}
        filter={{}}
        raw={{}}
        categories={[
          { name: 'Bensin', group: 'Transport' },
          // The pair that reads as one thing in a flat list and as two under
          // headings: eating versus getting about.
          { name: 'Kopi & Snack', group: 'Makan & Minum' },
          { name: 'Makan/minum', group: 'Makan & Minum' },
          { name: 'Laundry', group: 'Rumah' },
          { name: 'Parkir & Tol', group: null },
        ]}
        accounts={['Bank Mandiri']}
        ledgerSize={REPORT_ROWS.length}
      />
      <CategoryBreakdown summary={REPORT_SUMMARY} drill={reportDrill} />
    </div>
  ),
  // The three views of the report as the page renders them, opened on Per
  // cashflow, with a filter on so the folded summary has something to say.
  'laporan-segmen': (
    <ViewSwitch
      label="Bagian laporan"
      initial="cashflow"
      form="laporan-saring"
      segments={[
        { key: 'transaksi', label: 'Transaksi', count: REPORT_ROWS.length, href: '/laporan?sumber=manual&cari=kopi' },
        { key: 'kategori', label: 'Per kategori', href: '/laporan?sumber=manual&cari=kopi&bagian=kategori' },
        { key: 'cashflow', label: 'Per cashflow', href: '/laporan?sumber=manual&cari=kopi&bagian=cashflow' },
      ]}
      header={
        <PeriodReport
          summary={REPORT_SUMMARY}
          filter={{}}
          raw={{ sumber: 'manual', cari: 'kopi' }}
          categories={[{ name: 'Bensin', group: 'Transport' }]}
          accounts={['Bank Mandiri']}
          ledgerSize={REPORT_ROWS.length}
        />
      }
      views={{
        transaksi: <p>Daftar transaksi</p>,
        kategori: <CategoryBreakdown summary={REPORT_SUMMARY} drill={reportDrill} />,
        cashflow: <CashflowBreakdown summary={REPORT_SUMMARY} drill={reportDrill} />,
      }}
    />
  ),
}


/*
  Built the way the panel builds it, so a fixture cannot drift into showing a
  contribution the app would never produce for that target and horizon.
*/
function goal(target: bigint, years: number, saved = 0n) {
  const rate = suggestInstrument(years * 12).instrument.base
  return {
    target,
    years,
    startingBalance: saved,
    annualRate: rate,
    monthly: monthlyContribution(target, years * 12, rate, saved).monthly,
    currentYear: 2026,
  }
}

/*
  The pages that bring their own frame, rendered without the harness's padded
  `main`. See the `bare` argument in `render.ts` for why that matters.
*/
const SHELL_FIXTURES: Record<string, ReactElement> = {
  'shell-ringkasan': (
    <AppShell
      title="Ringkasan"
      email="rumah.tangga@contoh.com"
      current="/"
      lead="Angka bulan berjalan, dihitung dari transaksi yang sudah masuk."
    >
      <TransactionTable
        rows={TABLE_ROWS}
        accounts={TABLE_ACCOUNTS}
        categories={TABLE_CATEGORIES}
        caption="Transaksi terakhir"
        emptyText="Belum ada transaksi."
      />
    </AppShell>
  ),
  // A page whose destination lives in the sheet: the Lainnya tab carries the
  // current marker instead of any of the four.
  'shell-lainnya-aktif': (
    <AppShell title="Rencana" email="rumah.tangga@contoh.com" current="/rencana">
      <p className="text-subhead text-ink-muted">Isi halaman.</p>
    </AppShell>
  ),
  /*
    The tab bar with the worst thing in the application underneath it.

    Every other shell fixture puts the bar over a paragraph on the page canvas,
    which is a backdrop of one flat colour. A translucent bar over one flat
    colour composites to a number that says nothing, and axe cannot see past a
    backdrop filter at all: it walks ancestors for an opaque background, finds
    the canvas, and reports a ratio the reader will never actually experience.
    So the bar would go translucent and the strictest suite in this repository
    would stay green while quietly measuring the wrong thing.

    A Sankey is the answer because it is the densest, highest contrast surface
    here: thirty ribbons at full chroma and a set of labels in ink, all of which
    can sit directly under the bar at some scroll position on the dashboard.
    Whatever the tab labels measure over this is what they are worth.
  */
  'shell-over-chart': (
    <AppShell title="Ringkasan" email="rumah.tangga@contoh.com" current="/">
      <Sankey
        nodes={FULL_FLOW.nodes}
        links={FULL_FLOW.links}
        caption="Aliran uang 2026-07"
        id="alur-di-bawah-bar"
        note={<FoldedCategories folded={FULL_FLOW.folded} into={FULL_FLOW.foldedInto} />}
      />
    </AppShell>
  ),
  // A page one level in: no tab lights, so the way back is the back link.
  'shell-transaksi': (
    <AppShell
      title="Ubah transaksi"
      email="rumah.tangga@contoh.com"
      current="/transaksi"
      back={{ href: '/laporan?kategori=Makan&hal=2#daftar', label: 'Laporan' }}
    >
      <p className="text-sm text-ink-muted">Isi halaman.</p>
    </AppShell>
  ),
  // What a route-level loading.tsx paints: the static chrome stand-in around a
  // page skeleton. Its tab bar and account pill face the same geometry, axe and
  // touch-floor sweeps as the real shell.
  'shell-loading': (
    <ShellFallback title="Ringkasan" current="/">
      <DashboardSkeleton />
    </ShellFallback>
  ),
}

/*
  Same shell, folded to a rail. `documentFor` stamps `data-sidebar="collapsed"`
  on `<html>` for these the way the root layout does from the cookie, since a
  static fixture has no request to read one from.
*/
const SHELL_FIXTURES_COLLAPSED: Record<string, ReactElement> = {
  'shell-lipat': (
    <AppShell
      title="Ringkasan"
      email="rumah.tangga@contoh.com"
      current="/"
      lead="Angka bulan berjalan, dihitung dari transaksi yang sudah masuk."
    >
      <TransactionTable
        rows={TABLE_ROWS}
        accounts={TABLE_ACCOUNTS}
        categories={TABLE_CATEGORIES}
        caption="Transaksi terakhir"
        emptyText="Belum ada transaksi."
      />
    </AppShell>
  ),
}

async function write() {
  await mkdir(FIXTURE_DIR, { recursive: true })
  for (const [name, element] of Object.entries(FIXTURES)) {
    await writeFile(`${FIXTURE_DIR}/${name}.html`, await documentFor(element), 'utf8')
  }
  for (const [name, element] of Object.entries(SHELL_FIXTURES)) {
    await writeFile(`${FIXTURE_DIR}/${name}.html`, await documentFor(element, true), 'utf8')
  }
  for (const [name, element] of Object.entries(SHELL_FIXTURES_COLLAPSED)) {
    await writeFile(
      `${FIXTURE_DIR}/${name}.html`,
      await documentFor(element, true, { sidebar: 'collapsed' }),
      'utf8',
    )
  }
  const total =
    Object.keys(FIXTURES).length +
    Object.keys(SHELL_FIXTURES).length +
    Object.keys(SHELL_FIXTURES_COLLAPSED).length
  console.log(`${total} fixture pages written to ${FIXTURE_DIR}`)
}


void write()
