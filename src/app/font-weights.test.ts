import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every weight declared in the layout is a file the phone downloads before it
 * can paint text. Bold was dropped from the type scale (ADR 0010: weights are
 * 400 and 500), so declaring 600 again would cost a request and 24 KB for
 * nothing. Declared weights must be weights the code actually asks for.
 */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(tsx|css)$/.test(name) && !/\.test\./.test(name) ? [path] : []
  })
}

describe('font weights', () => {
  const layout = readFileSync('src/app/layout.tsx', 'utf8')
  const declared = [...layout.matchAll(/weight: '(\d+)'/g)].map((m) => m[1])

  it('declares only 400 and 500', () => {
    expect(new Set(declared)).toEqual(new Set(['400', '500']))
  })

  it('never asks for a bolder weight than it declares', () => {
    const offenders = sources('src').filter((path) =>
      /font-(semibold|bold|extrabold|black)|font-weight:\s*[6-9]00/.test(readFileSync(path, 'utf8')),
    )
    expect(offenders).toEqual([])
  })
})
