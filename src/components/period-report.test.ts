import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { activeChips } from './period-report'

describe('activeChips', () => {
  it('says nothing when nothing is filtered', () => {
    expect(activeChips({})).toEqual([])
    expect(activeChips({ cari: '', kategori: '', dari: '' })).toEqual([])
  })

  it('makes one chip per filter, and the date pair is one chip', () => {
    const chips = activeChips({ dari: '2026-12-01', sampai: '2026-12-15', kategori: 'Jajan', cari: 'gopay' })
    expect(chips.map((chip) => chip.label)).toEqual([expect.stringContaining('sampai'), 'Jajan', '“gopay”'])
  })

  it('removes only its own filter and keeps the rest, including the open view', () => {
    const chips = activeChips({ kategori: 'Jajan', cari: 'gopay', bagian: 'kategori', hal: '3' })
    const withoutSearch = chips.find((chip) => chip.label === '“gopay”')!
    const query = new URL(withoutSearch.href, 'http://x').searchParams
    expect(query.get('cari')).toBeNull()
    expect(query.get('kategori')).toBe('Jajan')
    expect(query.get('bagian')).toBe('kategori')
    // A page number belongs to the old result set.
    expect(query.get('hal')).toBeNull()
  })

  it('drops the whole query when the last filter goes', () => {
    expect(activeChips({ cari: 'gopay' })[0].href).toBe('/laporan#daftar')
  })

  it('ignores a source or cashflow it does not know', () => {
    expect(activeChips({ sumber: 'bukan-sumber', cashflow: 'bukan-aliran' })).toEqual([])
  })

  it('keeps every value of a repeated parameter', () => {
    const chips = activeChips({ cari: 'a', akun: ['GoPay', 'Cash'] })
    const query = new URL(chips.find((chip) => chip.label === '“a”')!.href, 'http://x').searchParams
    expect(query.getAll('akun')).toEqual(['GoPay', 'Cash'])
  })
})

describe('the report page', () => {
  const source = readFileSync(new URL('./period-report.tsx', import.meta.url), 'utf8')

  it('keeps the search box outside the folded filter', () => {
    const fold = source.indexOf('<details className="group squircle')
    expect(source.indexOf('<SearchField')).toBeGreaterThan(-1)
    expect(source.indexOf('<SearchField')).toBeLessThan(fold)
    expect(source.slice(fold)).not.toContain('name="cari"')
  })

  it('has a visible button for the search, not only the Enter key', () => {
    expect(source).toMatch(/type="submit"\s+form=\{formId\}[\s\S]{0,300}Cari\s*<\/button>/)
  })
})
