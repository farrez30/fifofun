/**
 * The dashboard's shape, empty. Shared by the in-page Suspense fallback and
 * the route's loading.tsx, so both doors show the same room. Tall enough to
 * fill a phone: a shorter one leaves the footer in view, and the real page
 * pushes it off the screen as a layout shift.
 */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Memuat ringkasan">
      {/* Below `sm` the stats are a swipeable deck with the next card peeking,
          so the placeholder holds that shape too — a stacked grid here would
          read as the page changing its mind when the real one lands. */}
      <div className="flex gap-3 overflow-hidden sm:grid sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton squircle border border-line h-24 w-[85%] shrink-0 sm:w-auto" />
        ))}
      </div>
      <div className="skeleton squircle border border-line h-64" />
      <div className="skeleton squircle border border-line h-80" />
      <div className="skeleton squircle border border-line h-64" />
    </div>
  )
}
