/**
 * The funds page's shape, empty. Shared by the Suspense fallback and loading.tsx.
 *
 * Tall enough to fill a phone: the summary, then pots about as tall as a real
 * one. A shorter placeholder leaves the footer in view and the real list pushes
 * it off the screen, a layout shift of 0,1 on a phone.
 */
export function FundsSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Memuat pos dana">
      <div className="skeleton squircle h-24" />
      <div className="skeleton squircle h-32" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="skeleton squircle h-28" />
      ))}
    </div>
  )
}
