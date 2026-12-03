import Link from 'next/link'
import type { BudgetLine, BudgetReview } from '@/lib/ledger/budget'
import type { Kokpit } from '@/lib/ledger/kokpit'
import { formatIdr } from '@/lib/money'

/**
 * The first thing the home screen says: how much can be spent each day for the
 * rest of the month, and what is left in each envelope (ADR 0010).
 *
 * Two pieces on purpose. The ring and the per-day figure answer "may I spend
 * now?"; the envelopes answer "where is it tight?". Everything below on the
 * page is the longer story and stays where it was.
 *
 * Money is never coloured by hue alone: an overrun carries a minus sign and a
 * glyph as well as the red, and the category hue lives on the tab, never on the
 * figure, so the figure keeps full contrast whatever hue a household picked.
 */

const RING = { size: 96, stroke: 9 }
const RADIUS = (RING.size - RING.stroke) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

interface Props {
  kokpit: Kokpit
  review: BudgetReview
  /** Resolves a category name to the hue the rest of the app draws it with. */
  hueOf: (name: string) => number
  /** Where the envelope list continues: the budget page for this month. */
  moreHref: string
  /** How many envelopes to show before linking onward. */
  limit?: number
}

export function KokpitPanel({ kokpit, review, hueOf, moreHref, limit = 4 }: Props) {
  // Tightest first, by share used rather than rupiah left: `review.lines` is
  // ranked by rupiah over budget, which floats a Rp55.000 subscription above a
  // Rp1,2 juta food budget that is nearly gone. An overrun is a share above 100.
  const budgeted = review.lines
    .filter((line) => line.budget > 0n)
    .sort((a, b) => (b.share ?? 0) - (a.share ?? 0))
  const shown = budgeted.slice(0, limit)
  const derived = review.source === 'derived'

  return (
    <section aria-labelledby="kokpit" data-kokpit className="space-y-4">
      <div className="squircle flex items-center gap-4 rounded-md border border-line bg-surface p-4">
        <Ring kokpit={kokpit} />
        <div className="min-w-0">
          <h2 id="kokpit" className="text-xs text-ink-muted">
            {headline(kokpit, derived)}
          </h2>
          <p
            data-kokpit-figure
            className={`mt-1 tnum font-mono text-2xl font-medium ${
              kokpit.state === 'over' ? 'text-over' : 'text-accent'
            }`}
          >
            {figure(kokpit)}
          </p>
          <p className="mt-1 text-xs text-ink-muted">{context(kokpit)}</p>
        </div>
      </div>

      {shown.length > 0 ? (
        <ul className="space-y-2" data-envelopes>
          {shown.map((line) => (
            <Envelope key={line.category} line={line} hue={hueOf(line.category)} />
          ))}
        </ul>
      ) : null}

      {budgeted.length > shown.length ? (
        <div className="flex justify-end">
          <Link href={moreHref} className="inline-flex min-h-11 items-center text-sm text-accent">
            Semua amplop ({budgeted.length})
          </Link>
        </div>
      ) : null}
    </section>
  )
}

function headline(kokpit: Kokpit, derived: boolean): string {
  if (kokpit.state === 'none') return 'Belum ada anggaran bulan ini'
  if (kokpit.state === 'over') return 'Anggaran bulan ini sudah lewat'
  if (kokpit.perDay === null) return derived ? 'Sisa dari kebiasaanmu' : 'Sisa anggaran bulan ini'
  return derived ? 'Sesuai kebiasaan, aman dipakai per hari' : 'Aman dipakai per hari'
}

function figure(kokpit: Kokpit): string {
  if (kokpit.state === 'none') return 'Rp0'
  if (kokpit.state === 'over') return `−${formatIdr(-kokpit.remaining)}`
  return formatIdr(kokpit.perDay ?? kokpit.remaining)
}

function context(kokpit: Kokpit): string {
  if (kokpit.state === 'none') return 'Atur anggaran supaya angka harian muncul.'
  if (kokpit.state === 'over') return 'Pengeluaran melewati total anggaran.'
  if (kokpit.daysLeft === null) return `${Math.round(kokpit.used)}% anggaran terpakai`
  return `Sisa ${formatIdr(kokpit.remaining)} untuk ${kokpit.daysLeft} hari`
}

function Ring({ kokpit }: { kokpit: Kokpit }) {
  const filled = (kokpit.used / 100) * CIRCUMFERENCE
  const label =
    kokpit.state === 'none'
      ? 'Belum ada anggaran'
      : `${Math.round(kokpit.used)} persen anggaran terpakai`

  return (
    <svg
      role="img"
      aria-label={label}
      width={RING.size}
      height={RING.size}
      viewBox={`0 0 ${RING.size} ${RING.size}`}
      className="shrink-0"
    >
      <circle
        cx={RING.size / 2}
        cy={RING.size / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={RING.stroke}
        className="stroke-sunken"
      />
      <circle
        cx={RING.size / 2}
        cy={RING.size / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={RING.stroke}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
        transform={`rotate(-90 ${RING.size / 2} ${RING.size / 2})`}
        className={`ring-grow ${kokpit.state === 'over' ? 'stroke-over' : 'stroke-accent'}`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        className="fill-ink font-mono text-sm font-medium"
      >
        {kokpit.state === 'none' ? '–' : `${Math.round(kokpit.used)}%`}
      </text>
    </svg>
  )
}

function Envelope({ line, hue }: { line: BudgetLine; hue: number }) {
  const over = line.delta > 0n
  const left = over ? line.delta : -line.delta
  const share = Math.min(100, line.share ?? 100)
  // A bar only where the envelope is the news: over, or nearly empty. Every
  // envelope carrying one is the "mini bar on every card" tell, and the figure
  // already says how much is left.
  const showBar = over || share >= 85

  return (
    <li
      data-envelope
      className="squircle rounded-md border border-line bg-surface px-3 py-3"
    >
      <div className="grid grid-cols-[1fr_auto] items-end gap-x-3 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: `oklch(var(--category-l) var(--category-c) ${hue})` }}
          />
          <span className="truncate">{line.category}</span>
        </span>
        <span className={`tnum font-mono text-xl font-medium ${over ? 'text-over' : 'text-ink'}`}>
          {over ? (
            <>
              <span aria-hidden="true">▲ −</span>
              <span className="sr-only">lewat </span>
            </>
          ) : null}
          {formatIdr(left)}
        </span>
        <span className="text-xs text-ink-muted">
          {over ? 'lewat dari' : 'tersisa dari'} {formatIdr(line.budget)}
        </span>
        <span className="sr-only">{Math.round(share)} persen terpakai</span>
      </div>
      {showBar ? (
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken">
          <span
            // Not the accent: a bar only exists here because the envelope is
            // nearly gone, and the accent is the colour this screen uses for
            // "still safe" (the ring, the per-day figure).
            className={`bar-grow block h-full rounded-full ${over ? 'bg-over' : 'bg-warn'}`}
            style={{ width: `${share}%` }}
          />
        </div>
      ) : null}
    </li>
  )
}
