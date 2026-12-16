import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MonthNav } from './month-nav'

function render(period: string, thisMonth: string) {
  return renderToStaticMarkup(createElement(MonthNav, { period, thisMonth }))
}

describe('MonthNav', () => {
  it('reads as a stepper: previous, current, next, in that order', () => {
    const html = render('2026-12', '2026-12')
    const prev = html.indexOf('bulan=2026-11')
    const current = html.indexOf('aria-current="date"')
    const next = html.indexOf('bulan=2027-01')
    expect(prev).toBeGreaterThan(-1)
    expect(prev).toBeLessThan(current)
    expect(current).toBeLessThan(next)
  })

  it('draws an arrow on each step so the neighbours look like steps', () => {
    const html = render('2026-12', '2026-12')
    const steps = html.match(/<a [^>]*rel="(prev|next)"[\s\S]*?<\/a>/g) ?? []
    expect(steps).toHaveLength(2)
    for (const step of steps) expect(step).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('offers the way back only when away from this month', () => {
    expect(render('2026-12', '2026-12')).not.toContain('Bulan ini')
    expect(render('2026-10', '2026-12')).toContain('Bulan ini')
  })

  it('keeps previous, current, and next in one three-column row, not a wrapping flex', () => {
    const html = render('2026-12', '2026-12')
    const row = html.match(/<div class="grid grid-cols-\[1fr_auto_1fr\][^"]*">([\s\S]*?)<\/div>/)
    expect(row).not.toBeNull()
    expect(row![1]).toContain('rel="prev"')
    expect(row![1]).toContain('aria-current="date"')
    expect(row![1]).toContain('rel="next"')
    expect(row![1]).not.toContain('type="month"')
  })

  it('asks for the month in Indonesian', () => {
    expect(render('2026-12', '2026-12')).toMatch(/<input[^>]*type="month"[^>]*lang="id"|<input[^>]*lang="id"[^>]*type="month"/)
  })

  it('wraps the year when stepping from January and December', () => {
    expect(render('2026-01', '2026-12')).toContain('bulan=2025-12')
    expect(render('2026-12', '2026-12')).toContain('bulan=2027-01')
  })
})
