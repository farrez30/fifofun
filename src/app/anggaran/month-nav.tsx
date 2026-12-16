import Link from 'next/link'
import { CaretLeft } from '@phosphor-icons/react/dist/ssr/CaretLeft'
import { CaretRight } from '@phosphor-icons/react/dist/ssr/CaretRight'
import { NavHint } from '@/components/nav-hint'
import { formatMonthKey } from '@/lib/datetime'
import { addMonths } from '@/lib/ledger/funds'
import { BUTTON_QUIET, CONTROL } from '@/components/field-base'

/**
 * Which month is being budgeted.
 *
 * Two steps and a jump. The steps are what gets used, because budgeting is
 * almost always about the month next to the one on screen; the month field is
 * there for the once a year somebody goes back to check what December looked
 * like.
 *
 * A GET form rather than a picker that navigates on change: a form submits
 * without JavaScript, and a select that navigates on change traps a keyboard
 * user on whichever option they arrow past first.
 */

export function MonthNav({ period, thisMonth }: { period: string; thisMonth: string }) {
  const previous = addMonths(period, -1)
  const next = addMonths(period, 1)

  return (
    <nav aria-label="Bulan anggaran" className="space-y-3">
      {/* Tiga kolom tetap: dua tetangga selebar sisa ruang dan bulan terbuka di
          tengah. Dengan flex-wrap, panah di tombol membuat "Jan 2027" turun ke
          baris kedua di 390 px dan langkahnya tidak terbaca sebagai satu deret. */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <Link
        href={`/anggaran?bulan=${previous}`}
        rel="prev"
        className={`${BUTTON_QUIET} gap-1.5 justify-self-start`}
      >
        <CaretLeft aria-hidden="true" className="size-4 shrink-0" />
        {formatMonthKey(previous)}
        <NavHint className="ml-1.5" />
      </Link>

      <p aria-current="date" className="text-sm font-medium text-ink">
        {formatMonthKey(period)}
      </p>

      <Link
        href={`/anggaran?bulan=${next}`}
        rel="next"
        className={`${BUTTON_QUIET} gap-1.5 justify-self-end`}
      >
        {formatMonthKey(next)}
        <CaretRight aria-hidden="true" className="size-4 shrink-0" />
        <NavHint className="ml-1.5" />
      </Link>
      </div>

      <div className="flex flex-wrap items-center gap-3">
      {period === thisMonth ? null : (
        <Link
          href="/anggaran"
          className={BUTTON_QUIET}
        >
          Bulan ini
          <NavHint className="ml-1.5" />
        </Link>
      )}

      <form action="/anggaran" method="get" className="flex items-center gap-2">
        <label htmlFor="bulan" className="text-xs text-ink-muted">
          Buka bulan
        </label>
        <input
          id="bulan"
          type="month"
          name="bulan"
          lang="id"
          defaultValue={period}
          className={CONTROL}
        />
        <button
          type="submit"
          className={BUTTON_QUIET}
        >
          Buka
        </button>
      </form>
      </div>
    </nav>
  )
}
