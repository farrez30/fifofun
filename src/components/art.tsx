/**
 * The large line drawings (docs/look-dev.md).
 *
 * The files are not coloured pictures. Each is one WebP whose alpha carries the
 * drawing, and the colour comes from the accent token, painted through a CSS
 * mask. That is why one file serves both themes: lime on the dark canvas, olive
 * on the light one, with the contrast the token already guarantees. A normal
 * <img> would carry its own near-black ground into the light theme.
 *
 * Decorative by design. The sentence beside it says what is missing; a screen
 * reader gains nothing from hearing a picture described as well.
 */

const ART = {
  beranda: { width: 560, height: 758 },
  dana: { width: 560, height: 424 },
  masuk: { width: 560, height: 580 },
  tinjau: { width: 560, height: 456 },
  laporan: { width: 560, height: 857 },
} as const

export type ArtName = keyof typeof ART

export function Art({ name, className = '' }: { name: ArtName; className?: string }) {
  const { width, height } = ART[name]
  const mask = `url(/art/${name}.webp)`
  return (
    <span
      aria-hidden="true"
      // Height is set by the caller, and the aspect ratio gives the width, so the
      // box is its final size before the image has loaded and nothing shifts.
      className={`inline-block bg-accent ${className}`}
      style={{
        aspectRatio: `${width} / ${height}`,
        maskImage: mask,
        WebkitMaskImage: mask,
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
      }}
    />
  )
}
