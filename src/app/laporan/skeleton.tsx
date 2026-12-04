/**
 * The report's shape, empty. Shared by the Suspense fallback and loading.tsx.
 *
 * Tall enough to fill a phone. A shorter placeholder leaves the footer in view
 * and the real report pushes it off the screen: a layout shift of 0,1.
 */
export function ReportSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Memuat laporan">
      <div className="skeleton squircle border border-line h-32" />
      <div className="skeleton squircle border border-line h-24" />
      <div className="skeleton squircle border border-line h-64" />
      <div className="skeleton squircle border border-line h-64" />
      <div className="skeleton squircle border border-line h-64" />
    </div>
  )
}
