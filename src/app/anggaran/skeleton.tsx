/**
 * The budget page's shape, empty. Shared by the Suspense fallback and loading.tsx.
 *
 * Tall enough to fill a phone, and shaped like what lands: the month switcher,
 * the kokpit card, four envelopes, then the table. A shorter placeholder leaves
 * the footer in view; when the real page arrives it is pushed off the screen,
 * and that move counted as a layout shift of 0,093 on a phone.
 */
export function BudgetSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Memuat anggaran">
      <div className="skeleton squircle h-12" />
      <div className="skeleton squircle h-28" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="skeleton squircle h-[4.5rem]" />
      ))}
      <div className="skeleton squircle h-96" />
    </div>
  )
}
