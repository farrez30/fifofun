import Link from 'next/link'
import { CaretDown } from '@phosphor-icons/react/dist/ssr/CaretDown'
import { CaretRight } from '@phosphor-icons/react/dist/ssr/CaretRight'
import { formatJakarta } from '@/lib/datetime'
import type { CategoryTotal, PeriodFilter, PeriodSummary } from '@/lib/ledger/period'
import { CASHFLOW_LABELS, CASHFLOW_TYPES, type EntrySource } from '@/lib/ledger/types'
import { SOURCE_LABELS } from '@/lib/ledger/edit'
import { metaText } from '@/lib/meta'
import { formatIdr } from '@/lib/money'
import { CONTROL } from '@/components/field-base'
import { InfoTip } from '@/components/info-tip'

/**
 * The filter form and its answer.
 *
 * A plain `GET` form, so the browser does the work: no client component, no
 * state to keep in sync with the address bar, and every filter survives a
 * reload. The submit button is real, because a form that applies itself on every
 * keystroke fires a request per letter typed into the search field.
 */

interface Props {
  summary: PeriodSummary
  filter: PeriodFilter
  /** The query string as it arrived, so the form can show what was asked for. */
  raw: Record<string, string | string[] | undefined>
  /**
   * Every category name a row can carry, with the group it rolls into.
   *
   * The group is the heading, exactly as the assignment pickers do it: a flat
   * list puts "Belanja Harian" and "Jajan" side by side with nothing to say
   * that the first is shopping and the second is eating, and leaves a child
   * sitting next to a parent whose name it nearly repeats.
   */
  categories: { name: string; group: string | null }[]
  accounts: string[]
  ledgerSize: number
  /** The form's id, which the views name to carry the open view through a filter. */
  formId?: string
}

/**
 * The names under their headings, in the order they arrived. A category with
 * no group of its own gets one called "Lainnya" rather than floating above
 * the headings, where a browser draws it as if it belonged to none of them.
 */
function groupedCategories(
  categories: Props['categories'],
): { label: string; names: string[] }[] {
  const ordered: { label: string; names: string[] }[] = []
  const byLabel = new Map<string, { label: string; names: string[] }>()

  for (const category of categories) {
    const label = category.group ?? 'Lainnya'
    const existing = byLabel.get(label)
    if (existing) {
      existing.names.push(category.name)
      continue
    }
    const group = { label, names: [category.name] }
    byLabel.set(label, group)
    ordered.push(group)
  }

  return ordered
}

function value(raw: Props['raw'], key: string): string {
  const found = Array.isArray(raw[key]) ? raw[key][0] : raw[key]
  return found ?? ''
}

/**
 * What the folded filter is set to, in one line. The form is folded on every
 * visit because seven fields were a phone screen above every view, and a fold
 * is only honest if what it holds is said on the outside.
 */
function day(text: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatJakarta(new Date(`${text}T00:00:00+07:00`), 'date') : text
}

function appliedFilters(raw: Props['raw']): string {
  const parts: string[] = []
  const from = value(raw, 'dari')
  const to = value(raw, 'sampai')
  if (from || to) parts.push(`${from ? day(from) : 'awal'} sampai ${to ? day(to) : 'sekarang'}`)
  const cashflow = value(raw, 'cashflow')
  if (cashflow && cashflow in CASHFLOW_LABELS) parts.push(CASHFLOW_LABELS[cashflow as keyof typeof CASHFLOW_LABELS])
  if (value(raw, 'kategori')) parts.push(value(raw, 'kategori'))
  if (value(raw, 'akun')) parts.push(value(raw, 'akun'))
  const source = value(raw, 'sumber')
  if (source && Object.hasOwn(SOURCE_LABELS, source)) parts.push(`Sumber: ${SOURCE_LABELS[source as EntrySource]}`)
  if (value(raw, 'cari')) parts.push(`cari “${value(raw, 'cari')}”`)
  if (value(raw, 'titipan') === 'ya') parts.push('dengan titipan')
  return parts.length > 0 ? metaText(parts) : 'Semua transaksi'
}

/*
  The filter row was the one place in the app that sized its controls with
  padding instead of a height, which left six of them around 35px while every
  other form in the app stood at 44. Six controls is also the densest form here,
  so it is the worst place to be the exception.
*/
const LABEL = 'block text-sm font-medium text-ink'

/** One row of the report: a name, a share, a figure, and a bar for the share. */
function Line({
  name,
  note,
  share,
  total,
}: {
  name: string
  note: string
  share: number
  total: bigint
}) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm text-ink">
          {name}
          <span className="ml-2 text-xs text-ink-faint">{note}</span>
        </span>
        <span className="flex items-baseline gap-3">
          <span className="tnum text-xs text-ink-faint">
            {share.toFixed(1).replace('.', ',')}%
          </span>
          <span className="tnum font-mono text-sm text-ink">{formatIdr(total)}</span>
        </span>
      </div>

      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, share)}%` }} />
      </div>
    </>
  )
}

/**
 * Who the money went to inside one category.
 *
 * The level underneath the numbers, and the one that answers why a figure is
 * what it is. Eight at most: past that the honest answer is the ledger itself,
 * which the filter above reaches in one click.
 */
function Merchants({ line }: { line: CategoryTotal }) {
  if (line.merchants.length < 2) return null

  return (
    <details className="mt-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center text-xs text-ink-muted underline underline-offset-2 marker:content-none">
        Ke mana perginya
      </summary>
      <ul className="mt-1.5 space-y-1">
        {line.merchants.map((merchant) => (
          <li
            key={merchant.label}
            className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs"
          >
            <span className="text-ink-muted">
              {merchant.label}
              <span className="ml-2 text-ink-faint">{merchant.count}x</span>
            </span>
            <span className="tnum font-mono text-ink-muted">{formatIdr(merchant.total)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function PeriodReport({ summary, raw, categories, accounts, ledgerSize, formId = 'laporan-saring' }: Props) {
  const filtered =
    Boolean(value(raw, 'dari') || value(raw, 'sampai') || value(raw, 'cashflow')) ||
    Boolean(value(raw, 'kategori') || value(raw, 'akun') || value(raw, 'cari') || value(raw, 'sumber'))

  return (
    <div className="space-y-6">
      <details className="group squircle rounded-md border border-line bg-surface">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 text-sm font-medium text-ink">
          <CaretDown
            aria-hidden="true"
            className="size-4 shrink-0 text-ink-faint transition-transform duration-150 group-open:rotate-180"
          />
          Saring
          <span className="min-w-0 truncate font-normal text-ink-muted">{appliedFilters(raw)}</span>
        </summary>
        <form id={formId} method="get" className="border-t border-line p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>
              <span className={LABEL}>Dari tanggal</span>
              <input type="date" name="dari" defaultValue={value(raw, 'dari')} className={CONTROL} />
            </label>

            <label>
              <span className={LABEL}>Sampai tanggal</span>
              <input
                type="date"
                name="sampai"
                defaultValue={value(raw, 'sampai')}
                className={CONTROL}
              />
            </label>

            <label>
              <span className={LABEL}>Cashflow</span>
              <select name="cashflow" defaultValue={value(raw, 'cashflow')} className={CONTROL}>
                <option value="">Semua</option>
                {CASHFLOW_TYPES.map((cashflow) => (
                  <option key={cashflow} value={cashflow}>
                    {CASHFLOW_LABELS[cashflow]}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span className={LABEL}>Kategori</span>
              <select name="kategori" defaultValue={value(raw, 'kategori')} className={CONTROL}>
                <option value="">Semua</option>
                {groupedCategories(categories).map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.names.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            <label>
              <span className={LABEL}>Akun</span>
              <select name="akun" defaultValue={value(raw, 'akun')} className={CONTROL}>
                <option value="">Semua</option>
                {accounts.map((account) => (
                  <option key={account} value={account}>
                    {account}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span className={LABEL}>Sumber</span>
              <select name="sumber" defaultValue={value(raw, 'sumber')} className={CONTROL}>
                <option value="">Semua</option>
                {(Object.keys(SOURCE_LABELS) as EntrySource[]).map((source) => (
                  <option key={source} value={source}>
                    {SOURCE_LABELS[source]}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span className={LABEL}>Cari keterangan</span>
              <input
                type="search"
                name="cari"
                maxLength={100}
                defaultValue={value(raw, 'cari')}
                placeholder="misalnya indomaret"
                className={CONTROL}
              />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="h-11 rounded-sm bg-accent px-4 text-sm font-medium text-paper transition-colors duration-150 hover:bg-accent-strong"
            >
              Terapkan
            </button>

            {filtered ? (
              /* Sized to the button beside it rather than to its own text. A
                 standalone control is not covered by the inline-in-a-sentence
                 exemption, and padding alone left this at 37px against the 44 a
                 finger needs. */
              <a
                href="/laporan"
                className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm text-ink-muted underline underline-offset-2"
              >
                Bersihkan
              </a>
            ) : null}

            <label className="ml-auto flex items-center gap-2 text-xs text-ink-muted">
              <input
                type="checkbox"
                name="titipan"
                value="ya"
                defaultChecked={value(raw, 'titipan') === 'ya'}
                className="size-4 accent-accent"
              />
              Ikutkan uang titipan
            </label>
          </div>
        </form>
      </details>

      <div className="squircle rounded-md border border-line bg-surface p-4">
        <div className="flex items-start gap-1">
          <p className="min-w-0 flex-1 text-sm font-medium text-ink">
            {summary.matched === 0
              ? 'Tidak ada transaksi yang cocok dengan pilihan ini.'
              : `${summary.matched} transaksi dari ${ledgerSize} tercatat.`}
          </p>
          <InfoTip label="Yang tidak dihitung">
            <p>
              Perpindahan antar akunmu sendiri tidak dihitung sebagai masuk maupun keluar, supaya
              satu kali top-up tidak terbaca dua kali.
            </p>
          </InfoTip>
        </div>

        {summary.span ? (
          <p className="mt-1 text-sm text-ink-muted">
            {formatJakarta(summary.span.from, 'date')} sampai {formatJakarta(summary.span.to, 'date')}.
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-muted">
            Coba lebarkan rentang tanggalnya, atau kosongkan salah satu pilihan.
          </p>
        )}

        {summary.matched > 0 ? (
          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-ink-faint">Masuk</dt>
              <dd className="tnum mt-1 font-mono text-xl text-under">
                <span aria-hidden="true">+</span>
                {formatIdr(summary.inflow)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-faint">Keluar</dt>
              <dd className="tnum mt-1 font-mono text-xl text-ink">{formatIdr(summary.outflow)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-faint">Selisih</dt>
              <dd
                className={`tnum mt-1 font-mono text-xl ${summary.net < 0n ? 'text-over' : 'text-under'}`}
              >
                {summary.net < 0n ? '−' : summary.net > 0n ? '+' : ''}
                {formatIdr(summary.net < 0n ? -summary.net : summary.net)}
              </dd>
            </div>
          </dl>
        ) : null}
      </div>
    </div>
  )
}

/** Builds the address of the transactions behind one line, keeping the filter. */
type Drill = (change: Record<string, string>) => string

const DRILL_ROW = 'flex min-h-11 items-baseline justify-between gap-3 p-3 transition-colors duration-150 hover:bg-fill-quaternary'
// A finger-sized target around a line that is shorter than one on its own.
const DRILL_LINE = '-mx-1 flex min-h-11 flex-col justify-center rounded-sm px-1 py-0.5 transition-colors duration-150 hover:bg-fill-quaternary'

function NothingMatched() {
  return <p className="text-sm text-ink-muted">Tidak ada transaksi yang cocok dengan saringan ini.</p>
}

/**
 * Per cashflow, each line the way into the transactions it adds up.
 *
 * A total that cannot be opened is a dead end: Tagihan at Rp2,4 juta, and the
 * reader rebuilding that filter by hand to see which bills. The link keeps
 * every filter that is on and opens the list, not this view.
 */
export function CashflowBreakdown({ summary, drill }: { summary: PeriodSummary; drill: Drill }) {
  if (summary.byCashflow.length === 0) return <NothingMatched />

  return (
    <section aria-labelledby="per-cashflow">
      <h2 id="per-cashflow" className="mb-3 text-sm font-medium text-ink">
        Per cashflow
      </h2>
      <ul className="rows-inset squircle rounded-md border border-line bg-surface">
        {summary.byCashflow.map((line) => (
          <li key={line.cashflow}>
            <Link href={drill({ cashflow: line.cashflow })} className={DRILL_ROW}>
              <span className="text-sm text-ink">{line.label}</span>
              <span className="flex items-baseline gap-3">
                <span className="text-xs text-ink-faint">{line.count} transaksi</span>
                <span className="tnum font-mono text-sm text-ink">{formatIdr(line.total)}</span>
                <CaretRight aria-hidden="true" className="size-3.5 self-center text-ink-faint" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Per category, grouped, each category a way into its transactions.
 *
 * A group of several is not a link itself: the report filters by category
 * name, and a group's own name holds no transactions. Its pos are, once it is
 * opened, and a group of one is its category and links straight away.
 */
export function CategoryBreakdown({ summary, drill }: { summary: PeriodSummary; drill: Drill }) {
  if (summary.byGroup.length === 0) return <NothingMatched />

  return (
    <section aria-labelledby="per-kategori">
      <div className="mb-3 flex items-center gap-1">
        <h2 id="per-kategori" className="text-sm font-medium text-ink">
          Per kategori
        </h2>
        <InfoTip label="Cara persentase dihitung">
          <p>
            Persentasenya dihitung terhadap arah kategori itu sendiri: kategori pengeluaran
            dibandingkan dengan total keluar, kategori pemasukan dengan total masuk.
          </p>
        </InfoTip>
      </div>
      <ul className="rows-inset squircle rounded-md border border-line bg-surface">
        {summary.byGroup.map((group) => (
          <li key={`${group.cashflow} ${group.group}`} className="p-3">
            {group.categories.length > 1 ? (
              <Line name={group.group} note={CASHFLOW_LABELS[group.cashflow]} share={group.share} total={group.total} />
            ) : (
              <Link href={drill({ kategori: group.categories[0].category })} className={DRILL_LINE}>
                <Line name={group.group} note={CASHFLOW_LABELS[group.cashflow]} share={group.share} total={group.total} />
              </Link>
            )}

            {/* A group of one is the category itself, and opening it would
                show the same figure a second time. */}
            {group.categories.length > 1 ? (
              <details className="mt-1">
                {/* The whole row is the target, not the eight pixels of
                    text in it: a disclosure the size of its own label is
                    the smallest thing on the page and the one most often
                    reached for on a phone. */}
                <summary className="flex min-h-11 cursor-pointer list-none items-center text-xs text-accent underline underline-offset-2 marker:content-none">
                  {group.categories.length} pos di dalamnya
                </summary>
                <ul className="mt-2 space-y-2 border-l border-line pl-3">
                  {group.categories.map((line) => (
                    <li key={`${line.cashflow} ${line.category}`}>
                      <Link href={drill({ kategori: line.category })} className={DRILL_LINE}>
                        <Line name={line.category} note={`${line.count} transaksi`} share={line.share} total={line.total} />
                      </Link>
                      <Merchants line={line} />
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              group.categories.map((line) => <Merchants key={line.category} line={line} />)
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
