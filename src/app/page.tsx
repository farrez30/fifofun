import type { Metadata } from 'next'
import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { AppShell } from '@/components/app-shell'
import { StatCarousel } from '@/components/stat-carousel'
import { TransactionTable } from '@/components/transaction-table'
import { Balances } from '@/components/balances'
import { CashflowChart } from '@/components/cashflow-chart'
import { BudgetBullet } from '@/components/chart/budget-bullet'
import { FoldedCategories, Sankey } from '@/components/chart/sankey'
import { BalanceTrend } from '@/components/chart/balance-trend'
import { BalanceSwitch } from '@/components/chart/balance-switch'
import { CategorySparks } from '@/components/chart/category-sparks'
import { Waterfall } from '@/components/chart/waterfall'
import { BillsPanel } from '@/components/bills-panel'
import { Money, Stat } from '@/components/money'
import { KokpitPanel } from '@/components/kokpit'
import { NavHint } from '@/components/nav-hint'
import { MagnifyingGlass } from '@phosphor-icons/react/dist/ssr/MagnifyingGlass'
import { buildKokpit } from '@/lib/ledger/kokpit'
import { formatIdrCompact } from '@/lib/money'
import { ReceivablesPanel } from '@/components/receivables-panel'
import { formatJakarta, formatMonthKey } from '@/lib/datetime'
import { reviewBills } from '@/lib/ledger/bills'
import { reviewReceivables } from '@/lib/ledger/receivables'
import { proposeBudget, reviewBudget } from '@/lib/ledger/budget'
import { AccountScope } from '@/components/account-scope'
import { asMonthlySeries, computeAccountSeries } from '@/lib/ledger/account-series'
import { buildCategoryTrends } from '@/lib/ledger/category-trend'
import { categoryHue, categoryIcon } from '@/lib/ledger/palette'
import { rollUpByMonthAndCategory } from '@/lib/ledger/categories'
import { restateBalances } from '@/lib/ledger/restate'
import { buildFlow } from '@/lib/ledger/flow'
import {
  computeAccountMovements,
  computeMonthlySeries,
  findOverdrawnAccounts,
  findStalledAccounts,
  groupByMonth,
  reconcileBank,
} from '@/lib/ledger/monthly'
import {
  getAccounts,
  getAdjustments,
  getAllTransactions,
  getBudgets,
  getCategories,
  getHousehold,
  getLatestClosingBalance,
  getOpeningBalance,
} from '@/lib/queries/household'
import { getUser } from '@/lib/auth/session'
import { DashboardSkeleton } from './skeleton'
import { RecomputeAdjustments } from './recompute-adjustments'
import { findStaleAdjustments } from '@/lib/ledger/adjustments'
import { BUTTON_PRIMARY } from '@/components/field-base'
import { Unavailable } from '@/components/unavailable'
import { SegmentNav } from '@/components/segment-nav'
import { sectionHref, sectionOf } from '@/lib/sections'


/** How many of the newest transactions the home page lists. */
const RECENT_ROWS = 8
/** Budget rows on the dashboard; the budget page holds every one. */
const BUDGET_ROWS = 8

/*
  The home page in two halves. The top (Kokpit, the month in four figures,
  what needs attention) is always there, because it answers "may I spend?".
  The rest is four views of which the server renders only the open one, the
  way Pengaturan does: every view used to ship at once, 12 phone screens and
  a megabyte of HTML in production, for a reader who looks at one of them.
*/
const SECTIONS = ['uang', 'anggaran', 'tren', 'transaksi'] as const
type Section = (typeof SECTIONS)[number]
const SECTION_LABEL: Record<Section, string> = {
  uang: 'Uang',
  anggaran: 'Anggaran',
  tren: 'Tren',
  transaksi: 'Transaksi',
}

export const metadata: Metadata = { title: 'Ringkasan' }

/*
  Every page here blocks on runtime data by declaration, not by accident.

  Under Cache Components a page is expected to prerender a static shell and
  stream the dynamic parts into it, and the build fails on any page that reads
  cookies before returning JSX unless it either wraps everything in Suspense
  or opts out. This app opts out, for a reason that outranks the shell: the
  content security policy in proxy.ts is built around a nonce minted per
  request, with `strict-dynamic`, and a shell served from a cache cannot carry
  a nonce that does not exist yet. Dropping the nonce for hash-based SRI would
  be a security-posture change, not a performance tweak.

  So the wins live elsewhere: the data layer caches per-household answers
  (`use cache: private` in lib/queries), Server Actions expire them by tag,
  and the prefetched loading.tsx shells repaint the chrome on navigation.
  To be precise about what this flag does: `instant` only controls the
  dev-overlay VALIDATION for blocking navigations — it changes no runtime
  behaviour. Exporting `false` declares the blocking deliberate so the
  overlay stays quiet about it. The other pages export the same flag with a
  pointer to this comment.
*/
export const instant = false

function EmptyState() {
  return (
    <Unavailable
      art="beranda"
      heading
      title="Belum ada transaksi"
      action={
        <Link href="/impor" className={BUTTON_PRIMARY}>
          Impor e-Statement
        </Link>
      }
    >
      Unggah e-Statement Mandiri dalam format .xlsx untuk mengisi catatanmu.
    </Unavailable>
  )
}

async function Dashboard({ akun, section }: { akun: string; section: Section }) {
  const household = await getHousehold()
  if (!household) {
    // An account with no household has nothing to show and, until /gabung
    // existed, nothing to do about it either. One of these used to tell whoever
    // read it to run the seed script, which is an instruction for the person
    // who built the app shown to the person who did not.
    redirect('/gabung')
  }

  const [accounts, categories, transactions, openingBalance, printed, adjustments] = await Promise.all([
    getAccounts(household.id),
    /*
      Archived ones too. Every use of this list here is a lookup — the hue and
      icon for a name, which group a name rolls into — and a row filed to a
      category that has since been retired still deserves its mark. It is also
      what lets the bills panel tell "we stopped paying this" apart from "the
      household closed this", which are different answers.
    */
    getCategories(household.id, { includeArchived: true }),
    getAllTransactions(household.id),
    getOpeningBalance(household.id),
    getLatestClosingBalance(household.id),
    getAdjustments(household.id),
  ])

  if (transactions.length === 0) return <EmptyState />

  const series = computeMonthlySeries(transactions, openingBalance)
  const latest = series[series.length - 1]
  // The month before, for the comparison beside each headline figure. Undefined
  // on the first month recorded, where there is honestly nothing to compare to.
  const previous = series.length > 1 ? series[series.length - 2] : undefined
  const movements = computeAccountMovements(transactions, accounts)
  const overdrawn = findOverdrawnAccounts(movements)
  const accountName = new Map(accounts.map((account) => [account.id, account.name]))
  // Archived accounts are left out: their opening balance is not in this list.
  const staleAdjustments = findStaleAdjustments(
    transactions,
    adjustments.filter((row) => accountName.has(row.accountId)),
    new Map(accounts.map((account) => [account.id, account.openingBalance])),
  )
  const staleAccounts = new Set(staleAdjustments.map((row) => row.accountId))
  const stalled = findStalledAccounts(movements)
  const needsReview = transactions.filter((tx) => tx.needsReview).length

  // A budget the household set beats one derived from its own history, but an
  // empty panel on the first visit teaches nobody anything, so the median of the
  // recent months stands in until a real budget exists.
  const history = rollUpByMonthAndCategory(transactions)
  // Matched on the month rather than taken from the tail: a month with income
  // and no spending appears in the series and not in the rollup, and the two
  // would quietly drift apart by one.
  const currentIndex = history.findIndex((month) => month.month === latest.month)
  const setBudgets = await getBudgets(household.id, latest.month)
  const hasSetBudgets = Object.keys(setBudgets).length > 0
  const budgetReview = reviewBudget(
    latest.month,
    hasSetBudgets
      ? setBudgets
      : // Derived from the months before this one, never including it. A budget
        // that includes the month it is judging can never be exceeded.
        proposeBudget(currentIndex === -1 ? history : history.slice(0, currentIndex)),
    currentIndex === -1 ? {} : history[currentIndex].byCategory,
    hasSetBudgets ? 'manual' : 'derived',
  )

  /*
    The trend, scoped to one account when asked.

    The account list is the allow-list: an id nobody owns simply means every
    account, because a household should not be able to ask about somebody
    else's wallet by editing the address bar, and a page that errors on a stale
    link is worse than one that shows the default.
  */
  const scoped = accounts.find((account) => account.id === akun) ?? null
  const scopedPoints = scoped ? computeAccountSeries(transactions, scoped) : []

  // One place decides what a category looks like, so the flow diagram, the
  // month breakdown and the review queue cannot disagree about Belanja.
  //
  // Above buildFlow, not below it: buildFlow calls hueOf while it runs, so a
  // declaration underneath is still empty by the time the callback reads it.
  const categoryByName = new Map(categories.map((category) => [category.name, category]))
  const look = (name: string) => {
    const row = categoryByName.get(name)
    return {
      hue: categoryHue(row ?? { name, hue: null }),
      icon: row ? categoryIcon(row) : null,
    }
  }

  // The answer the page opens with. Judged against the budget the panel below
  // uses, set or derived, so the two can never disagree about what "left" is.
  const kokpit = buildKokpit(latest.month, budgetReview.totalBudget, budgetReview.totalActual, new Date())
  const monthLabel = formatMonthKey(latest.month)

  const views: Record<Section, () => React.ReactNode> = {
    uang: () => {
    // The import key, not the kind: a household with two bank accounts still
    // reconciles against the one the statement actually comes from.
    const bankAccount =
      accounts.find((account) => account.key === 'mandiri') ??
      accounts.find((account) => account.kind === 'bank')
    const reconciliation =
      bankAccount && printed ? reconcileBank(movements, bankAccount.id, printed.closing) : null
    // Which account a bill left from is part of the answer, and the ledger carries
    // the id rather than the name. Resolved here from the accounts already loaded
    // instead of joining it onto every transaction query in the app.
    const accountNameById = new Map(accounts.map((account) => [account.id, account.name]))
    const billsReview = reviewBills(
      transactions.map((tx) => ({
        ...tx,
        accountName: tx.fromAccountId ? (accountNameById.get(tx.fromAccountId) ?? null) : null,
      })),
      latest.month,
      {
        // Every bill the household has set up, so one that has never been paid is
        // still visible rather than absent.
        known: categories
          .filter((c) => c.cashflow === 'bills' && c.archivedAt === null)
          .map((c) => c.name),
        // And the ones it has retired, which stop being asked about at all.
        ended: categories
          .filter((c) => c.cashflow === 'bills' && c.archivedAt !== null)
          .map((c) => c.name),
        schedule: Object.fromEntries(
          categories
            .filter((c) => c.cashflow === 'bills')
            .map((c) => [c.name, { amount: c.billAmount, dueDay: c.billDueDay }]),
        ),
        today: formatJakarta(new Date(), 'iso-date'),
      },
    )
    const receivables = reviewReceivables(transactions)
      return (
        <>
          <section aria-labelledby="perjalanan">
            <h2 id="perjalanan" className="mb-3 text-sm font-medium text-ink">
              Dari saldo awal ke sisa uang
              <span className="ml-2 font-normal text-ink-muted">{monthLabel}</span>
            </h2>
            <Waterfall
              statement={latest.statement}
              caption={`Urutan yang membentuk sisa uang ${monthLabel}`}
            />
          </section>

          <section aria-labelledby="saldo">
            <h2 id="saldo" className="mb-3 text-sm font-medium text-ink">
              Uangnya ada di mana
            </h2>
            <Balances
              movements={movements}
              reconciliation={reconciliation}
              stalled={stalled}
              statementDate={printed?.periodEnd ?? null}
              accounts={accounts.map((account) => ({ id: account.id, kind: account.kind, logoUrl: account.logoUrl }))}
              today={formatJakarta(new Date(), 'iso-date')}
              entryKeys={Object.fromEntries(accounts.map((account) => [account.id, randomUUID()]))}
            />
          </section>

          <section aria-labelledby="tagihan">
            <h2 id="tagihan" className="mb-3 text-sm font-medium text-ink">
              Tagihan rutin
              <span className="ml-2 font-normal text-ink-muted">{monthLabel}</span>
            </h2>
            <BillsPanel review={billsReview} />
          </section>

          {receivables.receivables.length > 0 ? (
            <section aria-labelledby="piutang">
              <h2 id="piutang" className="mb-3 text-sm font-medium text-ink">
                Piutang
              </h2>
              <ReceivablesPanel review={receivables} />
            </section>
          ) : null}
        </>
      )
    },
    anggaran: () => {
    const categoryTrends = buildCategoryTrends(history)
      return (
        <section aria-labelledby="anggaran">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="anggaran" className="text-sm font-medium text-ink">
              Anggaran dan realisasi
              <span className="ml-2 font-normal text-ink-muted">{monthLabel}</span>
            </h2>
            {/* The panel judges spending against a budget. Until this link
                existed, the only way to set one was a database client. A Link,
                not an <a>: the bare anchor forced a full page load. */}
            <Link
              href={`/anggaran?bulan=${latest.month}`}
              className="text-sm text-accent underline underline-offset-2"
            >
              Atur anggaran {formatMonthKey(latest.month)}
            </Link>
          </div>
          <div className="space-y-4">
            <BudgetBullet
              review={budgetReview}
              caption={`Per kategori, ${monthLabel}`}
              income={latest.statement.income}
              limit={BUDGET_ROWS}
              moreHref={`/anggaran?bulan=${latest.month}`}
            />
            {/* The panel above says a category is above its usual. This says
                whether that is an accident or the fourth month of a climb, which
                is what decides whether anything needs doing about it. */}
            <CategorySparks
              review={categoryTrends}
              caption="Tiap kategori sepanjang bulan-bulan terakhir"
            />
          </div>
        </section>
      )
    },
    tren: () => {
    const latestEntries = groupByMonth(transactions).get(latest.month) ?? []
    const shownSeries = scoped ? asMonthlySeries(scopedPoints) : series
    const balanceCaption = scoped
      ? `Saldo ${scoped.name} di akhir tiap bulan`
      : 'Saldo di akhir tiap bulan'

    /*
      The same line with the balance adjustments spread back over the months
      they really belong to, offered beside the recorded one rather than instead
      of it. Nothing downstream sees this: budgets, "biasanya" and Rencana all
      keep reading the ledger as it was written, because those numbers are
      compared against figures the household can check.
    */
    const restated = restateBalances(shownSeries, transactions, scoped?.id ?? null)
    const restatementNote = `Penyesuaian saldo ${formatIdrCompact(restated.total)} dibukukan sekaligus di ${restated.bookedIn
      .map((month) => formatMonthKey(month, 'compact'))
      .join(' dan ')}.`
    const scopedEntries = scoped
      ? transactions.filter(
          (row) => row.fromAccountId === scoped.id || row.toAccountId === scoped.id,
        )
      : transactions

    /*
      One ribbon per group, named and coloured, with where the money came from on
      the left.

      Every category used to get its own ribbon, which was right while there were
      twenty of them: six named and a node called "9 kategori lain" answered the
      question with a number rather than with the names it stood for. There are
      forty-three now, and a column of forty-three is the same failure the other
      way round. The names are all still there, one level down, in Laporan.
    */
    const groupNameOf = new Map(
      categories
        .filter((category) => category.parentId !== null)
        .map((category) => [
          category.name,
          categories.find((row) => row.id === category.parentId)?.name ?? null,
        ]),
    )

    const flow = buildFlow(latest.statement, latestEntries, {
      drill: 'all',
      namedLimit: null,
      sources: true,
      groupOf: (name) => groupNameOf.get(name) ?? null,
      hueOf: (name) => look(name).hue,
    })
      return (
        <>
          <section aria-labelledby="aliran">
            <h2 id="aliran" className="mb-3 text-sm font-medium text-ink">
              Ke mana uangnya pergi
              <span className="ml-2 font-normal text-ink-muted">{monthLabel}</span>
            </h2>
            <Sankey
              nodes={flow.nodes}
              links={flow.links}
              caption={`Aliran uang ${monthLabel}`}
              note={<FoldedCategories folded={flow.folded} into={flow.foldedInto} />}
            />
          </section>

          <section aria-labelledby="tren">
            <h2 id="tren" className="mb-3 text-sm font-medium text-ink">
              Tren {shownSeries.length} bulan
              <span className="ml-2 font-normal text-ink-muted">{scoped?.name ?? 'Semua akun'}</span>
            </h2>
            <AccountScope
              accounts={accounts.map((account) => ({
                id: account.id,
                name: account.name,
                kind: account.kind,
                logoUrl: account.logoUrl,
              }))}
              current={scoped?.id ?? null}
            />
            <div className="space-y-4">
              <CashflowChart
                series={shownSeries}
                entries={scoped ? scopedEntries : transactions}
                look={look}
                scope={scoped ? { id: scoped.id, name: scoped.name } : undefined}
                caption={scoped ? `Masuk dan keluar ${scoped.name}` : 'Pemasukan dan pengeluaran'}
              />
              {/* The flows above, the level here. A month can look reasonable on its
                  own while being the fourth in a row that ended lower. */}
              {restated.total > 0n ? (
                <BalanceSwitch
                  recorded={<BalanceTrend series={shownSeries} caption={balanceCaption} />}
                  restated={<BalanceTrend series={restated.series} caption={balanceCaption} />}
                  note={restatementNote}
                  dipped={restated.series.some((month) => month.statement.sisaUang < 0n)}
                />
              ) : (
                <BalanceTrend series={shownSeries} caption={balanceCaption} />
              )}
              {scoped && stalled.some((account) => account.accountId === scoped.id) ? (
                <p className="text-xs text-ink-muted">
                  Akun ini hampir tidak pernah mengeluarkan uang di catatan, jadi garisnya kemungkinan
                  besar lebih tinggi daripada saldo sebenarnya.
                </p>
              ) : null}
            </div>
          </section>
        </>
      )
    },
    transaksi: () => (
        <section aria-labelledby="transaksi">
          <h2 id="transaksi" className="mb-3 text-sm font-medium text-ink">
            Transaksi terakhir
          </h2>
          {/* Eight, the last week or so of a normal household: a glance at what
              just landed. The rest is paged and filterable in Laporan, which is
              what the link says rather than leaving it to a sentence. */}
          <TransactionTable
            rows={[...transactions].slice(-RECENT_ROWS).reverse()}
            accounts={accounts}
            categories={categories}
            caption="Delapan transaksi terakhir"
            emptyText="Belum ada transaksi tercatat."
            from={`${sectionHref('/', { akun: scoped?.id }, 'transaksi', SECTIONS[0])}#transaksi`}
          />
          <div className="mt-2 flex justify-end">
            {transactions.length > RECENT_ROWS ? (
              <Link href="/laporan" className="inline-flex min-h-11 items-center text-sm text-accent">
                Lihat semua ({transactions.length.toLocaleString('id-ID')})
              </Link>
            ) : null}
          </div>
        </section>
    ),
  }

  const segments = SECTIONS.map((key) => ({
    key,
    label: SECTION_LABEL[key],
    href: sectionHref('/', { akun: scoped?.id }, key, SECTIONS[0]),
  }))

  return (
    <div className="space-y-10">
      <Link
        href="/laporan#cari"
        className="flex min-h-11 items-center gap-2 rounded-md border border-line bg-surface px-3 text-sm text-ink-muted transition-colors duration-150 hover:bg-fill-quaternary active:bg-fill-quaternary"
      >
        <MagnifyingGlass aria-hidden="true" className="size-4 shrink-0 text-ink-faint" />
        Cari transaksi
        <NavHint className="ml-auto" />
      </Link>

      <KokpitPanel
        kokpit={kokpit}
        review={budgetReview}
        hueOf={(name) => look(name).hue}
        moreHref={`/anggaran?bulan=${latest.month}`}
      />

      <section aria-labelledby="ringkasan-bulan">
        <h2 id="ringkasan-bulan" className="mb-3 text-sm font-medium text-ink">
          Bulan terakhir tercatat
          <span className="ml-2 font-normal text-ink-muted">{monthLabel}</span>
        </h2>
        <StatCarousel>
          <Stat
            label="Pemasukan"
            sen={latest.statement.income}
            previous={previous?.statement.income}
            previousLabel={previous ? formatMonthKey(previous.month) : undefined}
          />
          <Stat
            label="Pengeluaran"
            sen={latest.statement.spending}
            previous={previous?.statement.spending}
            previousLabel={previous ? formatMonthKey(previous.month) : undefined}
          />
          <Stat
            label="Tagihan"
            sen={latest.statement.bills}
            previous={previous?.statement.bills}
            previousLabel={previous ? formatMonthKey(previous.month) : undefined}
          />
          {scoped ? (
            <Stat
              label={`Saldo ${scoped.name}`}
              sen={scopedPoints[scopedPoints.length - 1]?.closing ?? 0n}
              previous={scopedPoints[scopedPoints.length - 2]?.closing}
              previousLabel={
                scopedPoints.length > 1 ? formatMonthKey(scopedPoints[scopedPoints.length - 2].month) : undefined
              }
              info={`Saldo akhir ${monthLabel} menurut catatan, termasuk perpindahan antar akun.`}
            />
          ) : (
            <Stat
              /*
                Not "Sisa uang". The figure is every account added together,
                and the wallets in it are top-ups the statement saw with
                payments it never did, so the total reads as money on hand when
                some of it is money already spent. The label says what it is,
                and the split below says how much of it can be vouched for.
              */
              label="Uang bisa dipakai"
              sen={latest.statement.sisaUang}
              previous={previous?.statement.sisaUang}
              previousLabel={previous ? formatMonthKey(previous.month) : undefined}
              info="Semua akun, turunan dari bulan sebelumnya. Berapa yang dipastikan bank ada di bagian Uangnya ada di mana."
            />
          )}
        </StatCarousel>
      </section>

      {overdrawn.length > 0 || staleAdjustments.length > 0 || needsReview > 0 ? (
        <section
          aria-labelledby="perlu-perhatian"
          className="squircle rounded-md border border-line bg-surface p-4"
        >
          <h2 id="perlu-perhatian" className="text-sm font-medium text-ink">
            <span aria-hidden="true" className="mr-1.5 text-warn">
              ▲
            </span>
            Perlu perhatian
          </h2>

          <div className="mt-3 space-y-3 text-sm">
            {overdrawn.length > 0 ? (
              <div>
                <p className="text-ink">
                  Saldo minus di {overdrawn.length} akun:{' '}
                  {overdrawn.map((account, index) => (
                    <span key={account.accountId}>
                      {index > 0 ? ', ' : ''}
                      {account.name} <Money sen={account.closing} />
                    </span>
                  ))}
                </p>
                <p className="mt-0.5 text-ink-muted">
                  {overdrawn.every((account) => staleAccounts.has(account.accountId))
                    ? 'Penyebabnya penyesuaian saldo yang sudah basi, di bawah ini.'
                    : (
                      <>
                        Saldo negatif berarti ada uang masuk yang tidak tercatat. Kalau uangnya
                        sudah ada sebelum catatan dimulai, isi saldo awalnya di{' '}
                        <Link href="/pengaturan" className="text-accent underline underline-offset-2">
                          Pengaturan
                        </Link>
                        ; kalau tidak, cocokkan saldonya di{' '}
                        <Link href="/catat" className="text-accent underline underline-offset-2">
                          Catat
                        </Link>
                        .
                      </>
                    )}
                </p>
              </div>
            ) : null}

            {staleAdjustments.length > 0 ? (
              <div>
                <p className="text-ink">
                  {staleAdjustments.length} penyesuaian saldo sudah basi:{' '}
                  {staleAdjustments.map((row, index) => (
                    <span key={row.id}>
                      {index > 0 ? ', ' : ''}
                      {accountName.get(row.accountId)} {formatJakarta(row.occurredAt, 'date')} jatuh di{' '}
                      <Money sen={row.landsAt} />, seharusnya <Money sen={row.actual} />
                    </span>
                  ))}
                </p>
                <p className="mt-0.5 text-ink-muted">
                  Ada mutasi yang masuk belakangan dengan tanggal sebelum penyesuaian itu, jadi
                  selisih yang dulu dicatat tidak pas lagi. Hitung ulang mengembalikan saldonya ke
                  angka yang kamu catat waktu itu.
                </p>
                <RecomputeAdjustments />
              </div>
            ) : null}

            {needsReview > 0 ? (
              <div>
                <p className="text-ink">
                  {needsReview} transaksi belum dipastikan kategorinya.
                </p>
                <p className="mt-0.5">
                  <Link href="/tinjau" className="text-accent underline underline-offset-2">
                    Tinjau sekarang
                  </Link>
                </p>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="space-y-6">
        <SegmentNav label="Bagian ringkasan" segments={segments} current={section} keepScroll />
        <div className="space-y-10">{views[section]()}</div>
      </div>
    </div>
  )
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getUser()
  if (!user) redirect('/login')

  const params = await searchParams
  const raw = Array.isArray(params.akun) ? params.akun[0] : params.akun
  const akun = raw?.trim() ?? ''
  const section = sectionOf(params.bagian, SECTIONS)

  return (
    <AppShell title="Ringkasan" email={user.email ?? ''} current="/">
      {/* Keyed on the scope, so switching account re-suspends rather than
          showing one account's chart under another one's heading. */}
      <Suspense key={akun} fallback={<DashboardSkeleton />}>
        <Dashboard akun={akun} section={section} />
      </Suspense>
    </AppShell>
  )
}
