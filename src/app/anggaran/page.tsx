import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { AppShell } from '@/components/app-shell'
import { buildBudgetPlan, parseMonthParam, type BudgetCategory } from '@/lib/ledger/budget-plan'
import { buildBudgetYear } from '@/lib/ledger/budget-year'
import {
  CARRY_POLICIES,
  addWeeks,
  buildCarrySeries,
  pickDefaultCategory,
  weekStartOf,
  type CarryPolicy,
} from '@/lib/ledger/carry'
import { reviewBudget } from '@/lib/ledger/budget'
import { buildKokpit } from '@/lib/ledger/kokpit'
import { categoryHue } from '@/lib/ledger/palette'
import { rollUpByMonthAndCategory } from '@/lib/ledger/categories'
import { addMonths } from '@/lib/ledger/funds'
import { computeMonthlySeries, monthKeyOf, monthKeyToString } from '@/lib/ledger/monthly'
import { typicalIncome } from '@/lib/ledger/snapshot'
import {
  getAllTransactions,
  getBudgetRows,
  getBudgetsForPeriods,
  getCategories,
  getHousehold,
  getOpeningBalance,
  getWeeklyBudgets,
} from '@/lib/queries/household'
import { getUser } from '@/lib/auth/session'
import { KokpitPanel } from '@/components/kokpit'
import { BudgetTable } from './budget-table'
import { CarryChart, type CarryPer } from './carry-chart'
import { MonthNav } from './month-nav'
import { BudgetSkeleton } from './skeleton'
import { YearStrip } from './year-strip'

export const metadata: Metadata = { title: 'Anggaran' }
/* Blocks on runtime data by design; the why lives in src/app/page.tsx above `instant`. */
export const instant = false


/**
 * What a month is allowed to cost.
 *
 * The dashboard has judged spending against a budget since the beginning, and
 * until now the only budget it could judge against was one derived from the
 * household's own median: a figure nobody chose, which cannot be exceeded in
 * any way that means anything. This is where a household actually decides.
 *
 * The month defaults to the current one rather than to the last month with
 * data, which is where the dashboard starts. Budgeting is about the month
 * being lived, and a link from the dashboard always carries its own `?bulan=`.
 */

async function Budgets({ params }: { params: Record<string, string | string[] | undefined> }) {
  const household = await getHousehold()
  if (!household) redirect('/gabung')

  // One clock for the whole render: the month picker's default, the pace
  // marker, and the projections must agree on what "now" is.
  const now = new Date()
  const thisMonth = monthKeyToString(monthKeyOf(now))
  const period = parseMonthParam(params.bulan, thisMonth)
  const previous = addMonths(period, -1)
  // The twelve months the year strip shows, oldest first, ending at the one
  // being edited. Deterministic order, so the private cache keys stably.
  const yearPeriods = Array.from({ length: 12 }, (_, i) => addMonths(period, i - 11))

  // The weekly window ends at the running week, or at the last Monday of a
  // past month being looked at.
  const thisWeek = weekStartOf(now)
  const lastWeekOfPeriod = weekStartOf(
    new Date(Date.parse(`${addMonths(period, 1)}-01T00:00:00+07:00`) - 1),
  )
  const lastWeek = period >= thisMonth ? thisWeek : lastWeekOfPeriod
  const weekPeriods = Array.from({ length: 12 }, (_, i) => addWeeks(lastWeek, i - 11))

  const [transactions, categories, saved, previousSaved, openingBalance, yearBudgets, weeklyBudgets] =
    await Promise.all([
      getAllTransactions(household.id),
      getCategories(household.id),
      getBudgetRows(household.id, period),
      getBudgetRows(household.id, previous),
      getOpeningBalance(household.id),
      getBudgetsForPeriods(household.id, yearPeriods),
      getWeeklyBudgets(household.id),
    ])

  // The same figure /dana calls typical: the median month of recorded income.
  const income = typicalIncome(computeMonthlySeries(transactions, openingBalance))

  const budgetable: BudgetCategory[] = categories
    .filter((category) => category.cashflow === 'spending' || category.cashflow === 'bills')
    .map((category) => ({
      id: category.id,
      name: category.name,
      cashflow: category.cashflow,
      icon: category.icon,
      hue: category.hue,
    }))

  if (budgetable.length === 0) {
    return (
      <div className="squircle rounded-md border border-line bg-surface p-6">
        <p className="text-sm font-medium text-ink">Belum ada kategori Spending atau Bills</p>
        <p className="mt-2 text-sm text-ink-muted">
          Anggaran ditetapkan per kategori pengeluaran.{' '}
          <a href="/pengaturan?bagian=kategori" className="text-accent underline underline-offset-2">
            Buat dulu satu di Pengaturan
          </a>
          .
        </p>
      </div>
    )
  }

  /*
    Rolled up by category id rather than by name, which the rollup does without
    a second implementation: the name it groups on is whatever is handed to it,
    and here that is the id. Keying on the name would merge a spending category
    and a bills category that happen to share one.
  */
  const byId = transactions.map((tx) => ({ ...tx, categoryName: tx.categoryId }))
  const history = rollUpByMonthAndCategory(byId)

  /*
    A wider net for the costs that arrive once a year. Road tax, an insurance
    premium or a pilgrimage instalment are rarely filed as spending or bills —
    they sit in a sinking fund or a goal — but they are exactly the costs a
    monthly budget hides, so the pattern is read across the cashflows money
    actually leaves through.
  */
  const periodicHistory = rollUpByMonthAndCategory(byId, {
    cashflows: ['spending', 'bills', 'sinking_fund', 'financial_goal', 'debt_payment'],
  })
  const periodicNames = Object.fromEntries(
    categories.map((category) => [category.id, category.name]),
  )

  const plan = buildBudgetPlan({
    period,
    previous,
    categories: budgetable,
    history,
    saved: Object.fromEntries(saved.map((row) => [row.categoryId, row.amount])),
    previousSaved: Object.fromEntries(previousSaved.map((row) => [row.categoryId, row.amount])),
    income: income > 0n ? income : null,
    now,
    periodicHistory,
    periodicNames,
  })

  // The month's verdict above the form that edits it: the same panel the home
  // screen opens with, judged against what is saved for this month.
  const budgets: Record<string, bigint> = {}
  const actuals: Record<string, bigint> = {}
  const hues = new Map<string, number>()
  for (const line of plan.lines) {
    if (line.amount !== '') budgets[line.name] = BigInt(line.amount)
    if (line.actualSen !== null) actuals[line.name] = BigInt(line.actualSen)
    hues.set(line.name, categoryHue({ name: line.name, hue: line.hue }))
  }
  const review = reviewBudget(period, budgets, actuals, 'manual')
  const kokpit = buildKokpit(period, review.totalBudget, review.totalActual, now)

  const year = buildBudgetYear({ periods: yearPeriods, history, budgets: yearBudgets })

  const carry = buildCarrySeries({
    categoryIds: budgetable.map((category) => category.id),
    months: yearPeriods,
    weeks: weekPeriods,
    thisMonth,
    thisWeek,
    monthlyUsed: history,
    weeklyUsed: rollUpByMonthAndCategory(byId, { periodOf: weekStartOf }),
    monthlyBudgets: yearBudgets,
    weeklyBudgets,
  })
  const asked = typeof params.kategori === 'string' ? params.kategori : null
  const initialCategory =
    (asked && carry.some((s) => s.categoryId === asked) ? asked : pickDefaultCategory(carry)) ??
    budgetable[0].id
  const initialPer: CarryPer = params.per === 'minggu' ? 'minggu' : 'bulan'
  const initialPolicy: CarryPolicy = CARRY_POLICIES.includes(params.sisa as CarryPolicy)
    ? (params.sisa as CarryPolicy)
    : 'bawa'

  return (
    <div className="space-y-5">
      <MonthNav period={period} thisMonth={thisMonth} />
      <KokpitPanel
        kokpit={kokpit}
        review={review}
        hueOf={(name) => hues.get(name) ?? categoryHue({ name, hue: null })}
        moreHref="#tabel-anggaran"
      />
      {/* The envelopes above show the four tightest; the rest are these rows. */}
      <div id="tabel-anggaran" className="scroll-mt-4">
        <BudgetTable plan={plan} />
      </div>
      <YearStrip view={year} />
      <CarryChart
        categories={budgetable.map((category) => ({ id: category.id, name: category.name }))}
        series={carry}
        initialCategory={initialCategory}
        initialPer={initialPer}
        initialPolicy={initialPolicy}
      />
    </div>
  )
}

export default async function AnggaranPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getUser()
  if (!user) redirect('/login')

  const params = await searchParams

  return (
    <AppShell
      title="Anggaran"
      email={user.email ?? ''}
      current="/anggaran"
    >
      <Suspense key={JSON.stringify(params)} fallback={<BudgetSkeleton />}>
        <Budgets params={params} />
      </Suspense>
    </AppShell>
  )
}
