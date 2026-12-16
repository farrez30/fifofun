import { existsSync, readFileSync, statSync } from 'node:fs'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

/**
 * Each drawing is a file, a declared size, and a line of provenance. The
 * declared size is what keeps the page from shifting before the image loads,
 * so it must be the file's real size, not a guess.
 */
const source = readFileSync('src/components/art.tsx', 'utf8')
const declared = [...source.matchAll(/^\s+(\w+): \{ width: (\d+), height: (\d+) \},$/gm)].map((m) => ({
  name: m[1],
  width: Number(m[2]),
  height: Number(m[3]),
}))
const provenance = readFileSync('public/art/PROVENANCE.md', 'utf8')

describe('art', () => {
  it('declares every drawing the screens use', () => {
    expect(declared.map((art) => art.name).sort()).toEqual(['beranda', 'dana', 'laporan', 'masuk', 'tinjau'])
  })

  for (const art of declared) {
    describe(art.name, () => {
      const path = `public/art/${art.name}.webp`

      it('exists, light enough, and has a provenance line', () => {
        expect(existsSync(path)).toBe(true)
        expect(statSync(path).size).toBeLessThan(40 * 1024)
        expect(provenance).toContain(`\`${art.name}.webp\``)
      })

      it('is the size the component declares, with an alpha channel', async () => {
        const meta = await sharp(path).metadata()
        expect({ width: meta.width, height: meta.height }).toEqual({ width: art.width, height: art.height })
        expect(meta.hasAlpha).toBe(true)
      })
    })
  }
})
