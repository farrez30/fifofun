/**
 * The entry form's shape, empty. Shared by the Suspense fallback and loading.tsx.
 *
 * Tall enough to fill a phone and shaped like what lands: the direction chips,
 * the amount, the account row, the grouped card, the button, the recent list.
 * A shorter placeholder leaves the footer in view; when the real form arrives
 * the footer is pushed off the screen, and that move counted as a layout shift
 * of 0,087 on a phone (same cause as the budget page).
 */
export function EntrySkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Menyiapkan formulir">
      <div className="skeleton squircle h-24" />
      <div className="skeleton squircle h-28" />
      <div className="skeleton squircle h-32" />
      <div className="skeleton squircle h-72" />
      <div className="skeleton squircle h-12" />
      <div className="skeleton squircle h-60" />
    </div>
  )
}
