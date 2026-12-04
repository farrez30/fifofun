import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { expectMarksToRender, heightsOf } from './geometry'
import { FIXTURE_DIR } from './render'

/**
 * Charts, measured rather than looked at.
 *
 * The pages come from `fixtures.tsx`, which the test command renders first. See
 * the note there for why the rendering does not happen inside a spec.
 */

async function open(page: import('@playwright/test').Page, fixture: string) {
  await page.setContent(await readFile(`${FIXTURE_DIR}/${fixture}.html`, 'utf8'))
  // Every assertion below is a measurement, and a measurement taken before the
  // real face has been applied is a measurement of the fallback.
  await page.evaluate(() => document.fonts.ready)
}

/**
 * A label is two lines and is centred on its node, so once a node is thinner
 * than the label it carries, the next label is drawn across it. Two amounts
 * become one smudge and the diagram still reports itself as fine. This is the
 * check the drawing's own height is chosen to satisfy.
 */
async function expectNoLabelOverlap(page: import('@playwright/test').Page) {
  const boxes = await page.locator('svg text').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = (node as SVGGraphicsElement).getBoundingClientRect()
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
    }),
  )

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
      expect(overlaps, `labels ${i} and ${j} overlap`).toBe(false)
    }
  }
}

test.describe('pemasukan dan pengeluaran', () => {
  test('draws a bar for every month, tallest where the money is', async ({ page }) => {
    await open(page, 'cashflow')

    const income = await heightsOf(page, '[data-series="masuk"]')
    const spending = await heightsOf(page, '[data-series="keluar"]')

    expect(income).toHaveLength(4)
    expect(spending).toHaveLength(4)
    await expectMarksToRender(page)

    // November earned the most, so it owns the tallest income bar.
    expect(income.indexOf(Math.max(...income))).toBe(2)
    // October spent the most, and spent more than any month earned.
    expect(spending.indexOf(Math.max(...spending))).toBe(1)
    expect(Math.max(...spending)).toBeGreaterThan(Math.max(...income))

    // The quietest month still has to be visible, or the chart lies by omission.
    expect(Math.min(...spending)).toBeGreaterThan(0)
  })

  test('draws money in and money out in colours a reader can tell apart', async ({ page }) => {
    await open(page, 'cashflow')
    const colourOf = (series: string) =>
      page.locator(`[data-series="${series}"]`).first().evaluate((bar) => getComputedStyle(bar).backgroundColor)

    // Each side's own colour is the only thing that names the bar: the two sit
    // shoulder to shoulder with nothing printed on them.
    expect(await colourOf('masuk')).not.toBe(await colourOf('keluar'))
  })

  test('scales bars in proportion to the amounts', async ({ page }) => {
    await open(page, 'cashflow')
    const income = await heightsOf(page, '[data-series="masuk"]')

    // Rp6,1jt against Rp11,4jt is 0,535. Allow a pixel of rounding either way.
    const ratio = income[0] / income[2]
    expect(ratio).toBeGreaterThan(0.5)
    expect(ratio).toBeLessThan(0.57)
  })
})

test.describe('linimasa biaya anak', () => {
  test('gives every year of the projection a visible column', async ({ page }) => {
    await open(page, 'crunch')
    await expectMarksToRender(page)
    expect(await page.locator('[aria-label*="Anak pertama"]').count()).toBeGreaterThan(0)
  })
})

test.describe('anggaran per kategori', () => {
  test('renders a bar and a marker for every line', async ({ page }) => {
    await open(page, 'budget-derived')
    await expectMarksToRender(page)
    await expect(page.locator('ul > li')).toHaveCount(3)
  })

  test('never calls a derived figure an anggaran', async ({ page }) => {
    await open(page, 'budget-derived')

    // Scoped to the rows. The paragraph above them invites the household to set
    // a real budget, and that one is allowed to use the word.
    for (const row of await page.locator('ul > li').allInnerTexts()) {
      expect(row).not.toContain('anggaran')
    }
    const rows = await page.locator('ul > li').allInnerTexts()
    expect(rows.some((row) => row.includes('biasanya Rp36.500'))).toBe(true)
  })

  test('marks the overruns that move the month and leaves the rest quiet', async ({ page }) => {
    await open(page, 'budget-derived')

    // Two real breaches carry the glyph. Rp9.200 of bank charges does not.
    expect(await page.locator('ul > li span[aria-hidden="true"]').count()).toBe(2)
    await expect(page.getByText('1 kategori lewat sedikit')).toBeVisible()
  })
})

test.describe('uang yang belum diberi pos', () => {
  test('separates what was never assigned from what survived the month', async ({ page }) => {
    await open(page, 'budget-manual')
    const text = await page.locator('figure').innerText()

    // Rp6 juta earned against Rp4,8 juta budgeted.
    expect(text).toContain('Rp1.200.000')
    expect(text).toContain('belum diberi pos')
    // Sisa uang is a different figure and the panel has to say so, or the two
    // get read as the same number in two places.
    expect(text).toContain('bukan sisa uang')
  })

  test('says outright when the plan cannot close', async ({ page }) => {
    await open(page, 'budget-overcommitted')
    const text = await page.locator('figure').innerText()

    // Rp7,5 juta budgeted against Rp6 juta of income. Every row looks fine on
    // its own, which is exactly why the total needs saying.
    expect(text).toContain('Rp1.500.000 lebih besar dari pemasukan')
    expect(text).not.toContain('belum diberi pos')
  })

  test('stays silent where nothing was ever allocated', async ({ page }) => {
    await open(page, 'budget-derived')
    // The derived figures are a median of past months, not an allocation, so
    // there is no such thing as money left over from it.
    expect(await page.locator('figure').innerText()).not.toContain('belum diberi pos')
  })
})

test.describe('ringkasan alokasi anggaran', () => {
  test('draws the typed total against typical income, with the pace of the month', async ({
    page,
  }) => {
    await open(page, 'budget-table')

    // The static default sums the saved budgets, so the segments and the
    // income marker are both on screen before any hydration. One segment per
    // category carrying a figure, each in its own hue.
    const segments = page.locator('[data-summary-segment]')
    expect(await segments.count()).toBe(2)
    for (const segment of await segments.all()) {
      expect(await segment.evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(1)
    }
    const hues = await segments.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).backgroundColor),
    )
    expect(new Set(hues).size).toBe(2)
    await expect(page.locator('[data-summary-income]')).toBeVisible()

    // Every figure carries its share, because Rupiah alone cannot say whether
    // an amount is a lot.
    const summary = await page.locator('figure').first().innerText()
    expect(summary).toMatch(/\d+% dari pemasukan/)

    // Day 15 of 31 in the fixture clock.
    const paceText = await page.locator('[data-summary-pace]').innerText()
    expect(paceText).toContain('Hari ke-15 dari 31')
    expect(paceText).toContain('kalau ritmenya begini terus')
  })

  test('positions the pace hairline where the month actually is', async ({ page }) => {
    await open(page, 'budget-table')

    // 15/31 of the month elapsed; the mark should sit near halfway along its
    // bar, measured rather than trusted.
    const mark = page.locator('[data-pace-mark]').first()
    const at = await mark.evaluate((node) => {
      const bar = node.parentElement!.getBoundingClientRect()
      const own = node.getBoundingClientRect()
      return ((own.left - bar.left) / bar.width) * 100
    })
    expect(at).toBeGreaterThan(44)
    expect(at).toBeLessThan(53)
  })

  test('says outright when the allocation cannot close', async ({ page }) => {
    await open(page, 'budget-table-overcommitted')
    const text = await page.locator('figure').first().innerText()

    // Rp7,5 juta allocated against Rp6 juta of typical income.
    expect(text).toContain('melewati pemasukan biasanya')
    expect(text).toContain('Rp1.500.000')
  })

  test('prices a yearly cost per month from the ledger rhythm alone', async ({ page }) => {
    await open(page, 'budget-table-periodic')
    const periodic = await page.locator('[data-summary-periodic]').innerText()

    // Rp1.200.000 of road tax, twelve months apart, is Rp100.000 a month.
    expect(periodic).toContain('Pajak Kendaraan')
    expect(periodic).toContain('12 bulan')
    expect(periodic).toContain('Rp100.000')
  })

  test('says a household simply has no yearly pattern yet', async ({ page }) => {
    await open(page, 'budget-table')
    const summary = await page.locator('figure').first().innerText()

    expect(await page.locator('[data-summary-periodic]').count()).toBe(0)
    expect(summary).toContain('Belum ada biaya tahunan di catatanmu')
  })
})

test.describe('setahun ke belakang', () => {
  test('draws every recorded month and marks the ones that broke their budget', async ({
    page,
  }) => {
    await open(page, 'budget-year')

    // Five months of history, each with a visible bar.
    expect(await page.locator('[data-year-out]').count()).toBe(5)
    for (const bar of await page.locator('[data-year-out]').all()) {
      expect(await bar.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(0)
    }
    // Four budget markers, one per budgeted month.
    expect(await page.locator('[data-year-budget]').count()).toBe(4)

    // The sr table keeps the three states apart: over, unbudgeted, absent.
    const sr = await page.locator('figure table').innerText()
    expect(sr).toContain('lewat anggaran')
    expect(sr).toContain('tidak dianggarkan')
    expect(sr).toContain('belum ada data')
  })

  test('pins the newest month by default and reads it out', async ({ page }) => {
    await open(page, 'budget-year')

    await expect(page.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1)
    const readout = await page.locator('figure > p').first().innerText()
    expect(readout).toContain("Jul '26")
    expect(readout).toContain('Buka anggarannya')
  })
})

test.describe('sisa anggaran per kategori', () => {
  /*
    Expected figures worked by hand from the fixture (Rp1,2 jt a month):
    Feb 0,9 leaves 0,3; Mar 1,7 against 1,5 is over by 0,2; Apr 1,3 against
    1,0 is over; May has no budget and breaks the chain; Jun 1,0 leaves 0,2;
    Jul (running) 1,3 against 1,4 lives on the leftover.
  */
  test('draws each month in its own state under bawa', async ({ page }) => {
    await open(page, 'budget-carry')
    const states = await page
      .locator('[data-carry-status]')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-carry-status')))
    expect(states).toEqual(['aman', 'lewat', 'lewat', 'tanpa-anggaran', 'aman', 'pakai-bawaan'])

    // A leftover adds a green band (Mar, Jul), a minus takes a red one off
    // (Apr). Jun starts fresh after May, so it has neither.
    await expect(page.locator('[data-carry-band="tambah"]')).toHaveCount(2)
    await expect(page.locator('[data-carry-band="potong"]')).toHaveCount(1)
    // The base line is only drawn where it differs from the effective one.
    await expect(page.locator('[data-carry-base]')).toHaveCount(3)
    await expect(page.locator('[data-carry-effective]')).toHaveCount(5)

    // An over bar reaches past its effective line.
    const march = page.locator('[data-carry-period="2026-03"]')
    const bar = await march.locator('[data-carry-used]').boundingBox()
    const line = await march.locator('[data-carry-effective]').boundingBox()
    expect(bar!.y).toBeLessThan(line!.y)
  })

  test('reads the running month out and compares the three policies', async ({ page }) => {
    await open(page, 'budget-carry')
    await expect(page.locator('[role="radio"][aria-checked="true"][data-carry-period]')).toHaveCount(1)
    const readout = await page.locator('figure dl').first().innerText()
    expect(readout).toContain('Jul 2026')
    expect(readout).toContain('Rp1.400.000')
    expect(readout).toContain('sisa lalu')
    expect(readout).toContain('memakai sisa yang dibawa')

    const rows = await page.locator('[data-carry-compare]').allInnerTexts()
    expect(rows[0]).toMatch(/Bawa[\s\S]*2 dari 5[\s\S]*Rp1\.400\.000/)
    expect(rows[1]).toMatch(/Tabung[\s\S]*3 dari 5[\s\S]*Rp1\.200\.000[\s\S]*Rp200\.000/)
    expect(rows[2]).toMatch(/Biarkan[\s\S]*3 dari 5[\s\S]*Rp1\.200\.000/)
    await expect(page.locator('[data-carry-compare="bawa"]')).toHaveAttribute('aria-current', 'true')
  })

  test('weekly with tabung: an exception week, savings that paid an overrun', async ({ page }) => {
    await open(page, 'budget-carry-weekly')
    const states = await page
      .locator('[data-carry-status]')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-carry-status')))
    expect(states).toEqual(['tanpa-anggaran', 'tanpa-anggaran', 'aman', 'lewat', 'aman', 'aman'])
    // 100 saved, 70 of it paid the overrun, then 100 more.
    const tabung = await page.locator('[data-carry-compare="tabung"]').innerText()
    expect(tabung).toMatch(/1 dari 4[\s\S]*Rp130\.000/)
    // The weekly form opens on the running week.
    await expect(page.locator('select[name="weekStart"]')).toHaveValue('2026-07-13')
    await expect(page.getByText('Anggaran mingguan Kencan')).toBeVisible()
  })

  test('says what to do when a category has no weekly budget yet', async ({ page }) => {
    await open(page, 'budget-carry-empty')
    await expect(page.locator('[data-carry-period]')).toHaveCount(0)
    await expect(page.getByText('Jajan belum punya anggaran mingguan.', { exact: false })).toBeVisible()
  })
})

test.describe('perbandingan dengan bulan sebelumnya', () => {
  test('says which way each headline moved, and by how much', async ({ page }) => {
    await open(page, 'stats')
    const cards = await page.locator('[data-stat]').allInnerTexts()

    // Case insensitive: the labels are uppercased in CSS, and innerText reports
    // what the screen shows rather than what the markup says.
    // Rp6.587.500 to Rp8.171.629 is a rise of Rp1,6 juta, twenty four percent.
    expect(cards.some((card) => /Pemasukan[\s\S]*▲[\s\S]*Rp1,6jt[\s\S]*\(24%\)/i.test(card))).toBe(
      true,
    )
    // Rp4.324.411 down to Rp3.830.737.
    expect(cards.some((card) => /Pengeluaran[\s\S]*▼[\s\S]*Rp493,7rb/i.test(card))).toBe(true)
  })

  test('has a third thing to say when nothing changed', async ({ page }) => {
    await open(page, 'stats')
    await expect(page.getByText('Sama persis dari bulan sebelumnya')).toBeVisible()
  })

  test('says nothing at all on the first month recorded', async ({ page }) => {
    await open(page, 'stats')
    const card = page.locator('[data-stat]', { hasText: 'Sisa uang' }).last()
    await expect(card).not.toContainText('bulan sebelumnya')
    await expect(card).not.toContainText('▲')
  })

  test('leaves the judgement to the household, and uses no colour for it', async ({ page }) => {
    await open(page, 'stats')

    /*
      More spending is not automatically worse and more income is not
      automatically better. A month with a large Kesehatan bill and a month with
      a large Belanja bill move this line identically.
    */
    const colours = await page.$$eval('p', (nodes) =>
      nodes
        .filter((node) => /bulan sebelumnya|dari 2026-01/.test(node.textContent ?? ''))
        .map((node) => getComputedStyle(node).color),
    )
    expect(colours.length).toBeGreaterThan(0)
    expect(new Set(colours).size).toBeLessThanOrEqual(2)
  })
})

test.describe('sankey', () => {
  test('gives every flow a ribbon with area', async ({ page }) => {
    await open(page, 'sankey')
    await expectMarksToRender(page)

    // Rp45.700 against Rp8jt is a hairline, and a hairline that rounds away
    // takes a whole category off the diagram without saying so.
    const areas = await page.$$eval('svg path, svg rect', (nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect()
        return box.width * box.height
      }),
    )
    expect(areas.length).toBeGreaterThan(0)
    expect(areas.filter((area) => area === 0)).toEqual([])
  })
})

test.describe('tagihan rutin', () => {
  test('separates paid from due, and never by colour alone', async ({ page }) => {
    await open(page, 'bills')
    await expectMarksToRender(page)

    const rows = await page.locator('tbody tr').allInnerTexts()
    expect(rows.length).toBeGreaterThan(0)

    // Every row carries the state in words as well as in a glyph and a hue.
    for (const row of rows) {
      expect(row).toMatch(/Sudah dibayar|Belum dibayar|Lama tidak muncul/)
    }
  })

  test('quotes what an unpaid bill is going to cost', async ({ page }) => {
    await open(page, 'bills')
    const spotify = page.locator('tbody tr', { hasText: 'Langganan Spotify' })
    await expect(spotify).toContainText('Belum dibayar')
    // The usual amount is the point: an unpaid bill that cannot say what it
    // costs leaves the reader to go and look it up.
    await expect(spotify).toContainText('Rp104.900')
  })

  test('says how late a bill is, and whether its amount was stated or guessed', async ({ page }) => {
    await open(page, 'bills')

    // Due on the 5th, looked at on the 20th, with the amount set in Pengaturan.
    const rent = page.locator('tbody tr', { hasText: 'Bayar Kontrakan' })
    await expect(rent).toContainText('lewat 15 hari')
    await expect(rent).toContainText('Rp1.500.000')
    await expect(rent).toContainText('ditetapkan')

    // Only the date was set, so the amount stays the median and is not
    // dressed up as a promise.
    const spotify = page.locator('tbody tr', { hasText: 'Langganan Spotify' })
    await expect(spotify).toContainText('lewat 12 hari')
    await expect(spotify).not.toContainText('ditetapkan')

    // Paid, so its date is shown plainly rather than as late.
    await expect(page.locator('tbody tr', { hasText: 'Wifi' })).toContainText('tgl 31')
    await expect(page.getByText('2 sudah lewat jatuh tempo', { exact: false })).toBeVisible()
  })
})

test.describe('piutang', () => {
  test('reads the state from the ledger, not from the name', async ({ page }) => {
    await open(page, 'receivables')
    const text = await page.locator('body').innerText()

    // Alma paid the same day. The panel has to say so even though nothing in
    // the debt's own name changed.
    expect(text).toContain('Lunas')
    expect(text).toContain('Baru sebagian')
  })
})

test('never reports nothing-recorded as everything-paid', async ({ page }) => {
  await open(page, 'bills-untouched')
  const text = await page.locator('body').innerText()

  expect(text).not.toContain('sudah dibayar, Rp0')
  expect(text).toContain('Belum ada tagihan yang tercatat keluar bulan ini')
  // And it says what to do about it, rather than leaving a dead end.
  await expect(page.getByRole('link', { name: /antrean tinjau/i })).toBeVisible()
})

test.describe('penanda tahun lahir', () => {
  test('is a real slider, announced and reachable', async ({ page }) => {
    await open(page, 'crunch-interactive')

    const pins = page.getByRole('slider')
    await expect(pins).toHaveCount(2)

    for (const pin of await pins.all()) {
      // A marker that cannot say where it is is useless without eyes.
      await expect(pin).toHaveAttribute('aria-label', /Tahun lahir/)
      await expect(pin).toHaveAttribute('aria-valuenow', /^\d{4}$/)
      await expect(pin).toHaveAttribute('aria-valuetext', /^\d{4}$/)
    }
  })

  test('puts each marker on the column it names', async ({ page }) => {
    await open(page, 'crunch-interactive')
    await expectMarksToRender(page)

    const offsets = await page.getByRole('slider').evaluateAll((pins) =>
      pins.map((pin) => {
        const box = pin.getBoundingClientRect()
        const centre = box.left + box.width / 2
        const label = pin.getAttribute('aria-valuenow')
        const column = [...document.querySelectorAll('[aria-label]')].find((node) =>
          node.getAttribute('aria-label')?.includes(`, ${label}:`),
        )
        if (!column) return null
        const target = column.getBoundingClientRect()
        return Math.abs(centre - (target.left + target.width / 2))
      }),
    )

    // Within a column's width of the bar it points at. Dividing by count - 1
    // instead of centring put these half a column out at both ends.
    for (const offset of offsets) {
      if (offset === null) continue
      expect(offset).toBeLessThan(12)
    }
  })

  test('keeps a finger-sized target', async ({ page }) => {
    await open(page, 'crunch-interactive')
    const boxes = await page
      .getByRole('slider')
      .evaluateAll((pins) => pins.map((pin) => pin.getBoundingClientRect().width))
    for (const width of boxes) expect(width).toBeGreaterThanOrEqual(44)
  })
})

test.describe('air terjun saldo', () => {
  /** Every bar, left to right edge, in the order the chart lists them. */
  function bars(page: import('@playwright/test').Page) {
    return page.$$eval('[data-step]', (nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect()
        return { id: node.getAttribute('data-step') ?? '', left: box.left, right: box.right }
      }),
    )
  }

  test('draws one bar per term that moved, and none for the rest', async ({ page }) => {
    await open(page, 'waterfall')
    await expectMarksToRender(page)

    // Investasi, sinking fund, tujuan and cicilan were all nothing in February.
    // A row per zero would be four labels explaining that nothing happened.
    expect((await bars(page)).map((bar) => bar.id)).toEqual([
      'opening',
      'income',
      'bills',
      'spending',
      'piutang',
      'closing',
    ])
  })

  test('starts each step where the last one finished', async ({ page }) => {
    await open(page, 'waterfall')

    /*
      The whole claim of a waterfall is that the bars chain, and the connector
      line drawn in each row is where the previous running total landed. A bar
      that does not meet its own connector means the running total jumped with
      no term to explain it, and nothing in the picture would say so.

      That the connector sits at the previous total is arithmetic, and is
      asserted in the unit tests. What can only be measured here is whether the
      bar was laid out against it.
    */
    const gaps = await page.$$eval('[data-continues-from]', (lines) =>
      lines.map((line) => {
        const row = line.parentElement
        const bar = row?.querySelector('[data-step]')
        if (!bar) return null
        const at = line.getBoundingClientRect().left
        const box = bar.getBoundingClientRect()
        return {
          from: line.getAttribute('data-continues-from'),
          gap: Math.min(Math.abs(box.left - at), Math.abs(box.right - at)),
        }
      }),
    )

    expect(gaps).toHaveLength(5)
    for (const entry of gaps) {
      expect(entry, 'a connector with no bar beside it').not.toBeNull()
      expect(entry?.gap, `the bar after ${entry?.from} does not meet it`).toBeLessThan(2)
    }
  })

  test('sizes each step in proportion to what it moved', async ({ page }) => {
    await open(page, 'waterfall')
    const drawn = await bars(page)
    const width = (id: string) => {
      const bar = drawn.find((b) => b.id === id)
      if (!bar) throw new Error(`no bar for ${id}`)
      return bar.right - bar.left
    }

    // Rp3.830.737 of spending against Rp2.690.151 of bills is 1,424.
    expect(width('spending') / width('bills')).toBeGreaterThan(1.38)
    expect(width('spending') / width('bills')).toBeLessThan(1.47)

    // Rp102.000 beside an axis reaching Rp12 juta is under one percent of the
    // plot, and rounding it away would delete a term from the reconciliation.
    expect(width('piutang')).toBeGreaterThan(0)
  })

  test('hangs the overdrawn month below zero, off the same line', async ({ page }) => {
    await open(page, 'waterfall-overdrawn')
    const drawn = await bars(page)
    const opening = drawn.find((bar) => bar.id === 'opening')
    const closing = drawn.find((bar) => bar.id === 'closing')

    // Both anchors are measured from zero, so the positive one begins where the
    // negative one ends. If they do not meet, the axis has lost its zero.
    expect(Math.abs((closing?.right ?? 0) - (opening?.left ?? 0))).toBeLessThan(2)
    expect(closing?.left ?? 0).toBeLessThan(opening?.left ?? 0)
  })

  test('fits a phone without hiding the amounts off the side', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 812 })
    await open(page, 'waterfall')

    /*
      The document not scrolling sideways is not the same as the chart being
      readable. Laid out in three columns this needed six hundred pixels, and
      what a phone showed on arrival was a stack of labels whose bars and
      figures were both parked past the right edge of a scroller.
    */
    const clipped = await page.$$eval('figure *', (nodes) =>
      nodes
        // The screen-reader table is meant to overflow its one pixel box. That
        // is how it stays out of the way, and nobody looks at it.
        .filter((node) => !node.closest('.sr-only'))
        .filter((node) => node.scrollWidth - node.clientWidth > 1)
        .map((node) => node.className || node.tagName),
    )
    expect(clipped).toEqual([])

    for (const row of await page.locator('ol > li').allInnerTexts()) {
      expect(row).toMatch(/Rp/)
    }

    // Five labels of "Rp30jt" do not fit across a plot this narrow, and the top
    // two used to print as "Rp30jtRp40jt". Checked either side of the breakpoint
    // that decides how many of them are drawn.
    for (const width of [320, 640]) {
      await page.setViewportSize({ width, height: 812 })

      const boxes = await page.$$eval('figure > div span', (nodes) =>
        nodes
          .filter((node) => node.getBoundingClientRect().width > 0)
          .map((node) => {
            const box = node.getBoundingClientRect()
            return { text: node.textContent ?? '', left: box.left, right: box.right }
          })
          .sort((a, b) => a.left - b.left),
      )

      expect(boxes.length, `no axis labels at ${width}px`).toBeGreaterThan(1)
      for (let i = 1; i < boxes.length; i++) {
        expect(
          boxes[i].left,
          `${boxes[i - 1].text} runs into ${boxes[i].text} at ${width}px`,
        ).toBeGreaterThanOrEqual(boxes[i - 1].right)
      }
    }
  })

  test('says which way each step went without relying on colour', async ({ page }) => {
    await open(page, 'waterfall')

    for (const row of await page.locator('ol > li').allInnerTexts()) {
      // Anchors are levels rather than movements and carry no arrow.
      if (/Saldo awal|Sisa uang/.test(row)) continue
      // An arrow and a sign for the eye, the word itself for a screen reader.
      expect(row).toMatch(/[▲▼]/)
      expect(row).toMatch(/[+−]/)
      expect(row).toMatch(/masuk|keluar/)
    }
  })
})

test.describe('tren saldo', () => {
  test('puts a point on every month, in the order they happened', async ({ page }) => {
    await open(page, 'balance-trend')
    await expectMarksToRender(page)

    const dots = await page.$$eval('[data-point]', (nodes) =>
      nodes.map((node) => ({
        month: node.getAttribute('data-point') ?? '',
        x: node.getBoundingClientRect().left,
        y: node.getBoundingClientRect().top,
      })),
    )

    expect(dots.map((dot) => dot.month)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
    ])
    for (let i = 1; i < dots.length; i++) {
      expect(dots[i].x).toBeGreaterThan(dots[i - 1].x)
    }
  })

  test('puts the highest balance highest', async ({ page }) => {
    await open(page, 'balance-trend')
    const at = async (month: string) =>
      (await page.locator(`[data-point="${month}"]`).boundingBox())?.y ?? 0

    // February closed at Rp5,15jt and March at Rp2,45jt. Screen coordinates run
    // downwards, so the larger balance has to sit at the smaller y.
    expect(await at('2026-02')).toBeLessThan(await at('2026-03'))
    expect(await at('2026-02')).toBeLessThan(await at('2026-01'))
  })

  test('draws a line rather than an area, because the axis is cropped', async ({ page }) => {
    await open(page, 'balance-trend')

    /*
      A cropped floor is the only way to see a household's balance move, and it
      is exactly what makes a filled shape lie: the fill claims a ratio between
      the months that is not true. The chart says so in words as well.
    */
    const polyline = page.locator('svg polyline')
    await expect(polyline).toHaveCount(1)
    await expect(polyline).toHaveAttribute('fill', 'none')
    await expect(page.locator('figure')).toContainText('bukan nol')
    // The info button's icon is an svg of its own; only the chart's count.
    expect(await page.locator('svg:not(button svg) polygon, svg:not(button svg) path').count()).toBe(0)
  })

  test('keeps two years of markers off each other on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, 'balance-trend-long')

    const dots = await page.$$eval('[data-point]', (nodes) =>
      nodes
        .map((node) => {
          const box = node.getBoundingClientRect()
          return { month: node.getAttribute('data-point') ?? '', left: box.left, right: box.right }
        })
        .sort((a, b) => a.left - b.left),
    )

    expect(dots).toHaveLength(23)
    // Every month keeps its dot, because the dot is what carries the figure on
    // hover. What has to give at this density is their size.
    for (let i = 1; i < dots.length; i++) {
      const previous = dots[i - 1]
      // The lowest month and the last one are drawn large on purpose, and are
      // allowed to sit closer to their neighbour than the small ones do.
      if (previous.right - previous.left > 6 || dots[i].right - dots[i].left > 6) continue
      expect(dots[i].left, `${previous.month} and ${dots[i].month} overlap`).toBeGreaterThan(
        previous.right,
      )
    }
  })

  test('never claims to be net worth while it only counts money', async ({ page }) => {
    await open(page, 'balance-trend')
    // A definition, so it sits in the caption's InfoTip (ADR 0007): in the
    // figure, one tap away, rather than in the visible text.
    const text = await page.locator('figure').textContent()
    expect(text).toContain('bukan kekayaan bersih')
  })

  test('opens on what was recorded, and says what the other reading is', async ({ page }) => {
    await open(page, 'balance-restated')

    // The recorded line is the default and the only one on the page: a
    // restatement is offered, never substituted.
    await expect(page.locator('[data-balance-switch] [role="radio"]')).toHaveCount(2)
    await expect(page.locator('[role="radio"][aria-checked="true"]')).toHaveText(
      'Seperti tercatat',
    )
    await expect(page.locator('figure')).toHaveCount(1)
    await expect(page.locator('[data-balance-switch]')).toBeVisible()
    // What is being offered is named before it is drawn.
    await expect(page.getByText('Penyesuaian saldo')).toBeVisible()
  })

  test('spreads the correction back without moving where the line ends', async ({ page }) => {
    const dotsOf = async (fixture: string) => {
      await open(page, fixture)
      return page.$$eval('[data-point]', (nodes) =>
        Object.fromEntries(
          nodes.map((node) => [
            node.getAttribute('data-point') ?? '',
            node.getBoundingClientRect().top,
          ]),
        ),
      )
    }

    const recorded = await dotsOf('balance-trend')
    const restated = await dotsOf('balance-trend-restated')

    /*
      Screen coordinates run downwards, so a month carrying part of the
      correction sits lower on the restated line. March booked it and is
      therefore identical in both — the destination never moves, only the path
      to it. The two charts crop their axis to their own range, so what is
      compared is the shape: the drop into March has to be shallower once the
      money is spread over the months it really left in.
    */
    const fall = (dots: Record<string, number>) => dots['2026-03'] - dots['2026-02']
    expect(fall(restated)).toBeLessThan(fall(recorded))
    expect(Object.keys(restated)).toEqual(Object.keys(recorded))

    // And the headline changes with it: the low is no longer the month the
    // correction was booked in, which is the whole reason for offering this.
    await open(page, 'balance-trend')
    await expect(page.locator('figure')).toContainText("Terendah Rp2,5jt di Mar '26")
    await open(page, 'balance-trend-restated')
    await expect(page.locator('figure')).toContainText("Terendah Rp2,2jt di Jan '26")
  })
})

test.describe('kategori sepanjang bulan', () => {
  test('gives every month of every category a mark with height', async ({ page }) => {
    await open(page, 'category-sparks')
    await expectMarksToRender(page)

    const sparks = await page.locator('[data-spark]').count()
    expect(sparks).toBe(4)

    // Rp80.500 beside a Rp4,8 juta peak is under two percent of the card. A
    // quiet month that rounds away leaves the surge with nothing to be a
    // surge against.
    const heights = await heightsOf(page, '[data-spark="Jajan"] [data-month]')
    expect(heights).toHaveLength(3)
    for (const height of heights) expect(height).toBeGreaterThan(0)
    expect(heights[2]).toBeGreaterThan(heights[0] * 10)
  })

  test('marks the category that ran away and leaves the steady ones alone', async ({ page }) => {
    await open(page, 'category-sparks')

    const jajan = page.locator('li', { hasText: 'Jajan' }).first()
    await expect(jajan).toContainText('jauh di atas biasanya')
    await expect(jajan).toContainText('Rp4.801.400')

    // Bank charges moved by Rp9.200. Both this panel and the budget panel have
    // to agree that is not worth an alarm.
    await expect(page.locator('li', { hasText: 'Biaya Bank' }).first()).toContainText(
      'seperti biasa',
    )
  })

  test('scales each card to itself, and says so rather than inviting comparison', async ({
    page,
  }) => {
    await open(page, 'category-sparks')

    const jajan = await heightsOf(page, '[data-spark="Jajan"] [data-month]')
    const bank = await heightsOf(page, '[data-spark="Biaya Bank"] [data-month]')

    /*
      Rp45.700 and Rp4.801.400 both fill their own card, because the shape is
      the content here and a shared axis would flatten every category except
      the largest into a line. The figures beside each chart carry the size.
    */
    expect(Math.max(...bank)).toBe(Math.max(...jajan))
  })

  test('names the categories that moved, before anyone has to scan the cards', async ({
    page,
  }) => {
    await open(page, 'category-sparks')
    const summary = await page.locator('figure > p').first().innerText()
    expect(summary).toContain('Jajan')
    expect(summary).not.toContain('Biaya Bank')
  })
})

test.describe('pos dana', () => {
  test('subtracts what came back out of the pot', async ({ page }) => {
    await open(page, 'funds')
    const savings = page.locator('li', { hasText: 'Tabungan' }).first()

    // Rp500.000 in and Rp200.000 out. Counting only the deposits would show a
    // pot with money in it that nothing can be spent from.
    await expect(savings).toContainText('Rp300.000')
    await expect(savings).toContainText('Sudah diambil lagi Rp200.000')
  })

  test('compares the two monthly figures rather than only the progress', async ({ page }) => {
    await open(page, 'funds')
    const wedding = page.locator('li', { hasText: 'Dana Menikah' }).first()

    /*
      How far along a goal is decides almost nothing. Twelve percent with a year
      to run and ninety percent due next month are opposite situations, and only
      the pair of monthly figures separates them.
    */
    await expect(wedding).toContainText('Biasanya Rp2jt per bulan')
    await expect(wedding).toContainText('perlu Rp3,7jt per bulan sampai Mar 2027')
  })

  test('puts the deadline that will be missed at the top', async ({ page }) => {
    await open(page, 'funds')
    const names = await page.locator('li > div > span').first().innerText()
    expect(names).toContain('Dana Menikah')
    await expect(page.getByText('1 pos tidak akan sampai tepat waktu')).toBeVisible()
  })

  test('says nothing it cannot know about a pot with no target', async ({ page }) => {
    await open(page, 'funds')
    const savings = page.locator('li', { hasText: 'Tabungan' }).first()

    await expect(savings).toContainText('Belum ada target')
    // No bar either: a progress bar with no target is a bar against nothing.
    expect(await savings.locator('[data-fund]').count()).toBe(0)
  })

  test('gives every pot with a target a bar with width', async ({ page }) => {
    await open(page, 'funds')
    await expectMarksToRender(page)

    // Rp6 juta against Rp50 juta is twelve percent, and Rp14 juta against
    // Rp200 juta is seven. The smaller one still has to be visible.
    const widths = await page.$$eval('[data-fund]', (nodes) =>
      nodes.map((node) => node.getBoundingClientRect().width),
    )
    expect(widths).toHaveLength(2)
    for (const width of widths) expect(width).toBeGreaterThan(1)
  })

  test('does not leave a household of empty pots at a dead end', async ({ page }) => {
    await open(page, 'funds-untouched')
    const text = await page.locator('body').innerText()

    // Every pot set up and none of them ever fed. Answering that with rows of
    // Rp0 and nothing else is the same failure the bills panel had.
    expect(text).toContain('Belum ada setoran yang tercatat masuk ke satu pos pun')
    expect(text).toContain('mencatat setoran ke rekening tabungan sebagai transfer')
    await expect(page.getByRole('link', { name: /antrean tinjau/i })).toBeVisible()
  })

  test('offers the one figure a person decides, and no others', async ({ page }) => {
    await open(page, 'funds')

    const fields = await page.locator('form input:not([type="hidden"])').count()
    // Two per pot, three pots: the target and the month it is wanted by.
    expect(fields).toBe(6)

    // Folded away until asked for. Setting a target happens once and then not
    // again for a year, and three open forms would bury the three progress
    // bars that are the point of the page.
    await expect(page.getByRole('button', { name: 'Simpan' }).first()).toBeHidden()
    await page.getByText('Ubah target').first().click()
    await expect(page.getByRole('button', { name: 'Simpan' }).first()).toBeVisible()
  })
})

test.describe('jalan ke tujuan', () => {
  /** Every drawn mark that has to agree about where the target line is. */
  function onTarget(page: import('@playwright/test').Page) {
    return page.evaluate(`(() => {
      const mid = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } }
      const plot = document.querySelector('svg').getBoundingClientRect()
      const tail = (i) => {
        const points = [...document.querySelectorAll('polyline')][i].getAttribute('points').split(' ')
        const [x, y] = points[points.length - 1].split(',').map(Number)
        return { x: plot.left + (x / 100) * plot.width, y: plot.top + (y / 100) * plot.height }
      }
      const span = document.querySelector('[data-earned]')
      const spanBox = span ? span.getBoundingClientRect() : null
      return {
        investedMark: mid(document.querySelector('[data-mark="arrival-invested"]')),
        idleMark: mid(document.querySelector('[data-mark="arrival-idle"]')),
        investedTail: tail(1),
        idleTail: tail(0),
        span: spanBox ? { left: spanBox.left, right: spanBox.right, months: Number(span.getAttribute('data-earned')) } : null,
        pin: mid(document.querySelector('[role="slider"]')),
        pinYear: document.querySelector('[role="slider"]').getAttribute('aria-valuenow'),
      }
    })()`) as Promise<{
      investedMark: { x: number; y: number }
      idleMark: { x: number; y: number }
      investedTail: { x: number; y: number }
      idleTail: { x: number; y: number }
      span: { left: number; right: number; months: number } | null
      pin: { x: number; y: number }
      pinYear: string
    }>
  }

  test('lands both curves on the target, and both markers with them', async ({ page }) => {
    await open(page, 'glidepath')
    await expectMarksToRender(page)
    const marks = await onTarget(page)

    // The whole reading depends on this. If either curve stopped short of the
    // target, the distance measured off along it would be between two points
    // that mean different things.
    for (const [name, point] of [
      ['invested curve', marks.investedTail],
      ['idle curve', marks.idleTail],
      ['idle marker', marks.idleMark],
    ] as const) {
      expect(Math.abs(point.y - marks.investedMark.y), `${name} left the target line`).toBeLessThan(2)
    }
    expect(Math.abs(marks.investedTail.x - marks.investedMark.x)).toBeLessThan(2)
    expect(Math.abs(marks.idleTail.x - marks.idleMark.x)).toBeLessThan(2)
  })

  test('puts the marker on the year its own arrival lands in', async ({ page }) => {
    await open(page, 'glidepath')
    await expectMarksToRender(page)
    const marks = await onTarget(page)

    // The marker sets the deadline and the chart draws the consequence, so a
    // marker sitting anywhere other than on the arrival would be a control that
    // does not point at what it controls. Both are placed through `slotFraction`
    // for exactly this reason.
    expect(Math.abs(marks.pin.x - marks.investedMark.x)).toBeLessThan(2)
    expect(marks.pinYear).toBe('2036')
  })

  test('measures the years earned between the two arrivals', async ({ page }) => {
    await open(page, 'glidepath')
    await expectMarksToRender(page)
    const marks = await onTarget(page)

    expect(marks.span).not.toBeNull()
    expect(marks.span!.months).toBeGreaterThan(0)
    // Within a marker's width of each end, since the span is inset by its own
    // border so the dots read as caps rather than as part of the bar.
    expect(Math.abs(marks.span!.left - marks.investedMark.x)).toBeLessThan(6)
    expect(Math.abs(marks.span!.right - marks.idleMark.x)).toBeLessThan(6)
  })

  test('draws nothing above the target', async ({ page }) => {
    await open(page, 'glidepath')

    const above = await page.evaluate(`(() => {
      const target = document.querySelector('[data-mark="arrival-invested"]').getBoundingClientRect()
      const line = target.top + target.height / 2
      const plot = document.querySelector('svg').getBoundingClientRect()
      const ys = [...document.querySelectorAll('polyline, polygon')].flatMap((node) =>
        node.getAttribute('points').split(' ').map((pair) => plot.top + (Number(pair.split(',')[1]) / 100) * plot.height),
      )
      return Math.min(...ys) - line
    })()`)

    // A curve allowed to keep compounding past its target tripled the height of
    // the plot and squashed the approach, which is the only part anybody reads.
    expect(Number(above)).toBeGreaterThan(-2)
  })

  test('separates the two curves without relying on colour', async ({ page }) => {
    await open(page, 'glidepath')
    const dashes = await page
      .locator('polyline')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('stroke-dasharray')))

    // Red and green are the pair that roughly one man in twelve cannot separate,
    // and these two are not that pair, but a legend resting on hue alone is a
    // legend that works for most people rather than for everybody.
    expect(dashes.filter(Boolean)).toHaveLength(1)
    expect(dashes.filter((dash) => dash === null)).toHaveLength(1)
  })

  test('says so when money left alone never arrives at all', async ({ page }) => {
    await open(page, 'glidepath-patient')
    await expectMarksToRender(page)

    await expect(page.locator('[data-mark="arrival-idle"]')).toHaveCount(0)
    await expect(page.locator('[data-mark="arrival-invested"]')).toHaveCount(1)
    await expect(page.getByText(/tidak sampai ke sana dalam 40 tahun/i)).toBeVisible()
  })

  test('drops the plot entirely for a goal already paid for', async ({ page }) => {
    await open(page, 'glidepath-covered')

    // An empty plot with both markers stacked in one corner reads as a chart
    // that is broken, not as a goal that is finished.
    await expect(page.locator('svg')).toHaveCount(0)
    await expect(page.getByText(/Tidak ada yang perlu disetor/i)).toBeVisible()
    await expect(page.getByText(/Kelebihannya Rp5\.000\.000/)).toBeVisible()
  })

  test('keeps a finger-sized marker', async ({ page }) => {
    await open(page, 'glidepath')
    const width = await page
      .getByRole('slider')
      .evaluate((pin) => pin.getBoundingClientRect().width)
    expect(width).toBeGreaterThanOrEqual(44)
  })

  test('is a real slider, announced and reachable', async ({ page }) => {
    await open(page, 'glidepath')
    const pin = page.getByRole('slider')
    await expect(pin).toHaveCount(1)
    await expect(pin).toHaveAttribute('aria-label', /Tahun target/)
    await expect(pin).toHaveAttribute('aria-valuenow', /^\d{4}$/)
    await expect(pin).toHaveAttribute('aria-valuemin', '2026')
  })
})

test.describe('anjuran dibanding kenyataan', () => {
  /** Each row's bar, its marker and the shaded side, in document order. */
  function rows(page: import('@playwright/test').Page) {
    return page.evaluate(`(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width } }
      return [...document.querySelectorAll('[data-group]')].map((bar) => {
        const track = bar.parentElement
        return {
          verdict: bar.getAttribute('data-verdict'),
          bound: bar.getAttribute('data-bound'),
          bar: box(bar),
          track: box(track),
          marker: box(track.querySelector('[data-marker]')),
          offside: box(track.querySelector('[data-offside]')),
          side: track.querySelector('[data-offside]').getAttribute('data-offside'),
        }
      })
    })()`) as Promise<
      {
        verdict: string
        bound: string
        bar: { left: number; right: number; width: number }
        track: { left: number; right: number; width: number }
        marker: { left: number; right: number; width: number }
        offside: { left: number; right: number; width: number }
        side: string
      }[]
    >
  }

  for (const fixture of ['adherence', 'adherence-healthy', 'adherence-hypothetical']) {
    test(`has every bar agree with its own verdict on ${fixture}`, async ({ page }) => {
      await open(page, fixture)
      const all = await rows(page)
      expect(all.length).toBeGreaterThan(0)

      for (const row of all) {
        // The verdict is arithmetic and the crossing is geometry, and a reader
        // takes the crossing at face value. If they ever disagreed the chart
        // would be contradicting the sentence printed under it.
        if (row.verdict === 'over') {
          expect(row.bar.right, row.bound).toBeGreaterThan(row.marker.left)
        } else if (row.verdict === 'short') {
          expect(row.bar.right, row.bound).toBeLessThan(row.marker.left)
        } else if (row.bound === 'min') {
          expect(row.bar.right).toBeGreaterThanOrEqual(row.marker.left - 1)
        } else {
          expect(row.bar.right).toBeLessThanOrEqual(row.marker.right + 1)
        }
      }
    })

    test(`shades the wrong side of the marker on ${fixture}`, async ({ page }) => {
      await open(page, fixture)

      for (const row of await rows(page)) {
        // The budget panel shares this bullet row, and there a bar past its
        // marker always means a breach. Here passing a floor is the household
        // doing well, so the track has to say which side is the wrong one.
        if (row.bound === 'min') {
          expect(row.side).toBe('below')
          expect(Math.abs(row.offside.left - row.track.left)).toBeLessThan(2)
          expect(Math.abs(row.offside.right - row.marker.left)).toBeLessThan(2)
        } else {
          expect(row.side).toBe('above')
          expect(Math.abs(row.offside.left - row.marker.left)).toBeLessThan(2)
          expect(Math.abs(row.offside.right - row.track.right)).toBeLessThan(2)
        }
      }
    })
  }

  test('names the two buckets it had to fold together, and only there', async ({ page }) => {
    await open(page, 'adherence-healthy')

    // Three groups on OJK: needs and kebaikan share the spending pot, while
    // instalments and the future pot are each readable on their own. Only the
    // folded row may carry the explanation, or the note stops meaning anything.
    await expect(page.locator('[data-group]')).toHaveCount(3)
    await expect(page.getByText(/dibaca sebagai satu angka/)).toHaveCount(1)
    await expect(page.getByText(/Kebutuhan pokok dan Kebaikan dibaca sebagai satu angka/)).toBeVisible()
  })

  test('says out loud when the verdict is against an income nobody earned', async ({ page }) => {
    await open(page, 'adherence-hypothetical')

    // Typing a hopeful salary into the simulator otherwise buys a flattering
    // verdict about spending that has not moved at all.
    await expect(page.getByText(/penghasilan yang kamu ketik/)).toBeVisible()

    await open(page, 'adherence')
    await expect(page.getByText(/penghasilan yang kamu ketik/)).toHaveCount(0)
  })

  test('reports a month that outspent its income rather than clamping it', async ({ page }) => {
    await open(page, 'adherence')
    await expect(page.getByText(/Rp2\.114\.946 lebih besar daripada penghasilan/)).toBeVisible()
  })

  test('reports income that never got a job', async ({ page }) => {
    await open(page, 'adherence-healthy')
    await expect(page.getByText(/Rp4\.000\.000 dari penghasilan bulan itu tidak masuk pos mana pun/)).toBeVisible()
  })
})

test.describe('aliran uang', () => {
  test('fades the other ribbons while one is pointed at', async ({ page }) => {
    await open(page, 'sankey-real')

    const ribbons = page.locator('[data-ribbon]')
    const count = await ribbons.count()
    expect(count).toBeGreaterThan(5)

    const before = await ribbons.evaluateAll((nodes) =>
      nodes.map((node) => Number(getComputedStyle(node).opacity)),
    )
    // Translucent to begin with, so that crossings stay legible.
    for (const opacity of before) expect(opacity).toBeCloseTo(0.28, 2)

    await ribbons.nth(2).hover()

    /*
      Polled rather than read once. The change is eased over 120ms, so a single
      reading taken the instant the pointer lands catches the value it started
      from and the test fails while the page is behaving perfectly.

      Following one thin ribbon from its source to its destination is guesswork
      when a dozen of them cross. The pointed-at one comes forward and the rest
      go back far enough to be out of the way rather than merely dimmer.
    */
    await expect
      .poll(async () => {
        const after = await ribbons.evaluateAll((nodes) =>
          nodes.map((node) => Number(getComputedStyle(node).opacity)),
        )
        return {
          pointedAtComesForward: after[2] > 0.5,
          everyOtherGoesBack: after.every((opacity, index) => index === 2 || opacity < 0.1),
        }
      })
      .toEqual({ pointedAtComesForward: true, everyOtherGoesBack: true })
  })

  test('puts every ribbon back when the pointer leaves', async ({ page }) => {
    await open(page, 'sankey-real')
    const ribbons = page.locator('[data-ribbon]')
    const count = await ribbons.count()

    await ribbons.nth(2).hover()
    await page.mouse.move(0, 0)

    await expect
      .poll(async () =>
        ribbons.evaluateAll((nodes) =>
          nodes.map((node) => Number(getComputedStyle(node).opacity).toFixed(2)),
        ),
      )
      .toEqual(Array.from({ length: count }, () => '0.28'))
  })

  test('traces a ribbon for a keyboard, not only for a pointer', async ({ page }) => {
    /*
      The isolation was pointer-only, and the pointer rules are gated behind
      `@media (hover: hover)` for a good reason: a sticky hover on a touch
      screen leaves a diagram that looks broken. The consequence was that
      somebody driving this with a keyboard could reach each flow's name
      through its `aria-label` and never see which flow it was.

      Focus is not gated, because focus arrives and leaves on purpose.
    */
    await open(page, 'sankey-real')
    const ribbons = page.locator('[data-ribbon]')

    await ribbons.nth(2).focus()

    await expect
      .poll(async () => {
        const after = await ribbons.evaluateAll((nodes) =>
          nodes.map((node) => Number(getComputedStyle(node).opacity)),
        )
        return {
          focusedComesForward: after[2] > 0.5,
          everyOtherGoesBack: after.every((opacity, index) => index === 2 || opacity < 0.1),
        }
      })
      .toEqual({ focusedComesForward: true, everyOtherGoesBack: true })
  })

  test('never writes one label across another', async ({ page }) => {
    await open(page, 'sankey-real')
    await expectNoLabelOverlap(page)
  })

  test('keeps every label inside the drawing', async ({ page }) => {
    await open(page, 'sankey-real')

    // SVG text does not wrap and is not clipped with an error: a label placed
    // outside the viewBox simply is not there, and the reader never learns that
    // an amount was meant to be.
    const escaped = await page.evaluate(() => {
      const svg = document.querySelector('svg')!
      const frame = svg.getBoundingClientRect()
      return [...svg.querySelectorAll('text')].filter((node) => {
        const box = node.getBoundingClientRect()
        return box.left < frame.left - 1 || box.right > frame.right + 1
      }).length
    })
    expect(escaped).toBe(0)
  })

  test('offers a way into the node that gathers the small categories', async ({ page }) => {
    await open(page, 'sankey-real')

    // "2 kategori lain" names a total and used to offer no way to find out what
    // was in it, which is the same dead end the funds page had.
    await expect(page.locator('svg tspan').filter({ hasText: '2 kategori lain' }).first()).toBeVisible()

    const rows = page.locator('[data-folded]')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toBeHidden()

    await page.getByText(/Lihat 2 kategori yang digabung/).click()
    await expect(rows.first()).toBeVisible()
    await expect(page.locator('[data-folded="Bensin"]')).toContainText('Rp200.000')
    await expect(page.locator('[data-folded="Dating"]')).toContainText('Rp100.000')
  })

  test('breaks down whichever destination is the larger one', async ({ page }) => {
    await open(page, 'sankey-real')

    // Spending outweighs bills in this month, so spending is what gets opened
    // up. The rule is checked properly in the unit tests; this is the wiring.
    const third = await page
      .locator('svg text')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
    expect(third.some((label) => label.startsWith('Makan/minum'))).toBe(true)
  })
})

/*
  `ChartReadout` itself needs no test here: this harness renders a fixture
  with `renderToStaticMarkup` and no script tag at all (see e2e/render.ts),
  so a client component's event handlers never attach and its `useState`
  never runs. That is also why the isolation tests above work — they lean
  on native `:hover`/`:focus-visible`, not on React. The readout's own
  positioning logic is pure and lives in `readout-logic.ts`, tested there
  with vitest; its wiring is confirmed against the running app, not a
  static fixture. What this harness can and does check is that every chart
  wired to `ChartReadout` carries what the readout and a screen reader both
  read from, and that none of them left the native tooltip it replaced.
*/
test.describe('readout melayang', () => {
  const CHARTS_WITH_READOUT = [
    'sankey-real',
    'balance-trend',
    'balance-trend-long',
    'glidepath',
    'glidepath-soon',
    'crunch-interactive',
  ]

  test('names every mark for the readout and for a screen reader alike', async ({ page }) => {
    for (const fixture of CHARTS_WITH_READOUT) {
      await open(page, fixture)

      const marks = await page.locator('[data-readout-label]').all()
      expect(marks.length).toBeGreaterThan(0)

      for (const mark of marks) {
        const label = await mark.getAttribute('data-readout-label')
        const value = await mark.getAttribute('data-readout-value')
        const accessibleName = await mark.getAttribute('aria-label')
        expect(label?.length).toBeGreaterThan(0)
        expect(value?.length).toBeGreaterThan(0)
        // The same two facts, said once for the eye and once for the ear.
        expect(accessibleName).toBe(`${label}: ${value}`)
      }
    }
  })

  test('never leaves the native tooltip a readout replaced', async ({ page }) => {
    for (const fixture of CHARTS_WITH_READOUT) {
      await open(page, fixture)
      await expect(page.locator('figure [title]')).toHaveCount(0)
    }
  })
})

test.describe('aliran uang lengkap', () => {
  test('names every category the month used, and folds none of them away', async ({ page }) => {
    await open(page, 'sankey-all')

    const labels = await page
      .locator('svg tspan')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))

    // A long name is cut to fit the gutter, so what can be asserted is that a
    // label exists which the full name starts with. The sinking fund is in the
    // list on purpose: a destination holding one category is exactly what the
    // single-drill picture used to skip.
    for (const name of ['Makan/minum', 'Belanja', 'Wifi', 'Tabungan', 'Pajak Kendaraan']) {
      expect(
        labels.some((label) => label !== '' && name.startsWith(label.replace('…', ''))),
        name,
      ).toBe(true)
    }
    expect(labels.some((label) => label.includes('kategori lain'))).toBe(false)
  })

  test('gives every ribbon a gradient of its own two ends', async ({ page }) => {
    await open(page, 'sankey-all')

    const gradients = await page.locator('svg defs linearGradient').evaluateAll((nodes) =>
      nodes.map((node) => node.id),
    )
    const fills = await page.locator('svg path[data-ribbon]').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('fill') ?? ''),
    )

    expect(gradients.length).toBe(fills.length)
    for (const fill of fills) {
      const id = /^url\(#(.+)\)$/.exec(fill)?.[1]
      expect(id, fill).toBeTruthy()
      expect(gradients).toContain(id)
    }

    // The category end of a ribbon is the category's own hue, which is what
    // makes one followable across the diagram.
    const stops = await page.locator('svg defs linearGradient stop').evaluateAll((nodes) =>
      nodes.map((node) => (node as SVGElement).style.stopColor),
    )
    expect(stops.some((colour) => colour.includes('--category-l'))).toBe(true)
  })

  test('grows tall enough to keep every label readable', async ({ page }) => {
    await open(page, 'sankey-all')

    const height = await page.locator('svg').evaluate((node) => node.getBoundingClientRect().height)
    expect(height).toBeGreaterThanOrEqual(420)

    await expectNoLabelOverlap(page)
    await expectMarksToRender(page)

    // Nothing may sit outside the frame on any side: SVG text is not clipped
    // with an error, it simply is not there.
    const escaped = await page.evaluate(() => {
      const svg = document.querySelector('svg')!
      const frame = svg.getBoundingClientRect()
      return [...svg.querySelectorAll('text')].filter((node) => {
        const box = node.getBoundingClientRect()
        return (
          box.left < frame.left - 1 ||
          box.right > frame.right + 1 ||
          box.top < frame.top - 1 ||
          box.bottom > frame.bottom + 1
        )
      }).length
    })
    expect(escaped).toBe(0)
  })
})

test.describe('rincian bulan', () => {
  test('breaks the pinned month down into categories and transactions', async ({ page }) => {
    await open(page, 'cashflow')

    // The latest month is pinned on arrival, because that is the one a reader
    // came to ask about.
    const detail = page.locator('[data-month-detail="2026-07"]')
    await expect(detail).toBeVisible()
    await expect(detail.locator('h3')).toContainText('Rincian Jul 2026')

    // Six spending or income categories plus the transfer, which is a category
    // in its own right even though it is not spending.
    const categories = detail.locator('table').first().locator('tbody tr')
    await expect(categories).toHaveCount(7)

    // The transfer is not one of the month's transactions: moving money
    // between your own accounts is neither money in nor money out.
    const transactions = detail.locator('table').nth(1).locator('tbody tr')
    await expect(transactions).toHaveCount(6)

    await expect(detail.locator('a[href^="/laporan?dari="]')).toHaveAttribute(
      'href',
      '/laporan?dari=2026-07-01&sampai=2026-07-31',
    )
  })

  test('draws no share bar too thin to see', async ({ page }) => {
    await open(page, 'cashflow')
    await expectMarksToRender(page)
  })
})

test.describe('kategori sepanjang bulan, selebihnya', () => {
  test('offers the categories it left out rather than only counting them', async ({ page }) => {
    await open(page, 'category-sparks-many')

    const summary = page.locator('summary')
    await expect(summary).toContainText(/Tampilkan \d+ kategori lain/)

    const hidden = page.locator('details [data-spark]')
    await expect(hidden.first()).toBeHidden()
    await summary.click()
    await expect(hidden.first()).toBeVisible()
  })

  test('reads a month without a tooltip', async ({ page }) => {
    await open(page, 'category-sparks-many')

    const card = page.locator('[data-spark]').first()
    await expect(card).toHaveAttribute('role', 'radiogroup')
    // The figure for the selected month is printed, not hidden in a title.
    const readout = page.locator('[role="status"]').first()
    await expect(readout).toContainText('Jul 2026')
    await expect(readout).toContainText('Rp')
  })
})

test.describe('pos dana, dari arah setoran', () => {
  test('answers when a monthly contribution lands, without a deadline', async ({ page }) => {
    await open(page, 'funds-planned')
    const wedding = page.locator('li', { hasText: 'Dana Menikah' }).first()

    // Rp46 juta left at Rp4 juta a month is twelve months from March 2026.
    await expect(wedding).toContainText('Direncanakan Rp4jt per bulan')
    await expect(wedding).toContainText('Mar 2027')
  })

  test('prices a contribution written as a share of income', async ({ page }) => {
    await open(page, 'funds-planned')
    const house = page.locator('li', { hasText: 'Dana Rumah' }).first()

    // Twenty percent of Rp10 juta, which nobody typed as an amount anywhere.
    await expect(house).toContainText('Direncanakan Rp2jt per bulan')
  })

  test('says a blank pot is blank in words, never in dashes', async ({ page }) => {
    await open(page, 'funds-planned')
    const savings = page.locator('li', { hasText: 'Tabungan' }).first()

    /*
      A pot with no target, no plan and nothing paid in has nothing to show
      but unknowns. Four rows of "belum …" was noise, and a dash in any slot
      reads as zero, which is a different claim: that a deadline exists and
      needs nothing paid into it. One sentence says it once.
    */
    await expect(savings).toContainText('Belum ada setoran, belum ada target.')
    expect(await savings.locator('dd').count()).toBe(0)
    await expect(savings).not.toContainText('—')
  })

  test('lists the usual rate only where a plan exists to compare it with', async ({ page }) => {
    await open(page, 'funds-planned')
    const withPlan = page.locator('li', { hasText: 'Dana Menikah' }).first()
    await expect(withPlan.locator('dt', { hasText: 'Biasanya' })).toHaveCount(1)

    const noPlan = page.locator('li', { hasText: 'Tabungan' }).first()
    await expect(noPlan.locator('dt', { hasText: 'Biasanya' })).toHaveCount(0)
  })

  test('offers both ends of the same goal, one at a time', async ({ page }) => {
    await open(page, 'funds-planned')
    const wedding = page.locator('li', { hasText: 'Dana Menikah' }).first()
    // The form is folded away until somebody wants it, which is also true of
    // every assertion about what is inside it.
    await wedding.locator('summary').click()

    // The pot was set up from its contribution, so that is the tab it opens on.
    const rate = wedding.getByRole('button', { name: 'Tentukan setoran' })
    await expect(rate).toHaveAttribute('aria-pressed', 'true')
    await expect(wedding.getByRole('button', { name: 'Tentukan tenggat' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    // A month input belongs to the other tab and is not on this one.
    expect(await wedding.locator('input[type="month"]').count()).toBe(0)
    expect(await wedding.locator('input[name="monthly"]').count()).toBe(1)
  })

  test('carries every money field as sen digits', async ({ page }) => {
    await open(page, 'funds-planned')
    const wedding = page.locator('li', { hasText: 'Dana Menikah' }).first()

    await expect(wedding.locator('input[name="amount"]')).toHaveValue('5000000000')
    await expect(wedding.locator('input[name="monthly"]')).toHaveValue('400000000')
  })
})

test.describe('rencana', () => {
  test('states the saved figure and the median without confusing the two', async ({ page }) => {
    await open(page, 'plan-household-full')
    const text = await page.locator('body').innerText()

    // Both figures, both named. A note that printed only one of them would
    // leave a reader unable to tell whether the field shows what they saved or
    // what the ledger says.
    expect(text).toContain('Tersimpan Rp8.171.629')
    expect(text).toContain('median Rp7.500.000 dari riwayatmu')
  })

  test('says out loud that something is unsaved', async ({ page }) => {
    await open(page, 'plan-household-full')
    await expect(page.getByRole('status')).toContainText('Belum disimpan')
  })

  test('keeps every control when it shrinks into the dock', async ({ page }) => {
    await open(page, 'plan-household-compact')

    // The same four answers, still typeable, still labelled for a reader who
    // cannot see the shape of the row.
    await expect(page.getByLabel('Penghasilan bulanan', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Dewasa', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Anak', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Penghasilan tidak tetap', { exact: true })).toHaveCount(0)
    await expect(page.getByLabel('Tidak tetap', { exact: true })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Kecilkan' })).toBeVisible()
  })

  test('can be put away and brought back', async ({ page }) => {
    await open(page, 'plan-household-minimised')
    const text = await page.locator('body').innerText()

    // Put away, it still says what it is holding, because a collapsed block
    // that shows nothing makes a reader open it to find out.
    expect(text).toContain('2 dewasa')
    expect(text).toContain('1 anak')
    expect(text).toContain('penghasilan tidak tetap')
    await expect(page.getByRole('button', { name: 'Tampilkan' })).toBeVisible()
  })

  test('submits the plan from outside the form it belongs to', async ({ page }) => {
    await open(page, 'plan-household-compact')
    const save = page.getByRole('button', { name: 'Simpan rencana' })

    // The dock rebuilds its own markup as it shrinks, so the fields live in a
    // form outside it and every button names that form.
    await expect(save).toHaveAttribute('form', 'rencana-simpan')
  })

  test('names the views and marks the one that is open', async ({ page }) => {
    await open(page, 'plan-index')
    const links = page.getByRole('navigation', { name: 'Bagian rencana' }).getByRole('link')

    await expect(links).toHaveCount(5)
    await expect(links.first()).toHaveAttribute('aria-current', 'page')
    await expect(links.first()).toHaveText('Alokasi')
    await expect(links.nth(1)).not.toHaveAttribute('aria-current', /.+/)
    // A real address under every view, so it works before hydration and in a new tab.
    await expect(links.nth(1)).toHaveAttribute('href', '/rencana?bagian=kesehatan')
    // The starting point is not a view: it stays in the dock above all of them.
    await expect(page.getByRole('link', { name: /Titik berangkat/ })).toHaveCount(0)
  })
})

test.describe('sasaran sentuh', () => {
  /*
    Every control a finger has to hit, measured rather than assumed. The
    checkbox rows failed this: a sixteen pixel box beside eighteen pixels of
    text is a target under half the minimum, while the account chips in the
    same app had always been forty-four.
  */
  const SURFACES = [
    'plan-household-full',
    'plan-household-compact',
    'transaksi-edit-manual',
    'settings-category-form',
    'budget-table',
    'catat-entry',
  ]

  test('gives every checkbox and radio a target a finger can hit', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })

    for (const fixture of SURFACES) {
      await open(page, fixture)
      const small = await page.$$eval(
        'input[type=checkbox], input[type=radio]',
        (nodes) =>
          nodes
            .map((node) => {
              // The label is the target: the box itself is deliberately small,
              // and on the icon picker it is one pixel and invisible.
              const target = node.closest('label') ?? node
              const box = target.getBoundingClientRect()
              return {
                name: (target.textContent ?? '').trim().slice(0, 30),
                height: Math.round(box.height),
                width: Math.round(box.width),
              }
            })
            .filter((row) => row.height < 24 || row.width < 24),
      )
      expect(small, `${fixture} has a target under 24px`).toEqual([])
    }
  })
})

test.describe('lebar halaman', () => {
  test('nothing pushes the page sideways on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })

    for (const fixture of [
      'cashflow',
      'bills',
      'crunch-interactive',
      'sankey',
      'waterfall',
      'balance-trend',
      'category-sparks',
      'funds',
      'glidepath',
      'glidepath-soon',
      'adherence',
      'adherence-healthy',
      'sankey-real',
      'marks',
      'review-queue',
      'catat-entry',
      'balances',
      'sankey-all',
      'account-scope',
      'category-sparks-many',
      'plan-household-compact',
      'funds-planned',
      'settings-accounts',
      'settings-category-form',
      'transaction-table',
      'transaksi-edit-manual',
      'transaksi-split',
      'budget-table',
      'budget-table-overcommitted',
      'budget-table-periodic',
      'budget-year',
      'budget-carry',
      'budget-carry-weekly',
      'balance-restated',
    ]) {
      await open(page, fixture)

      const { doc, body } = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }))

      /*
        `sr-only` is position:absolute, and overflow only clips a descendant
        whose containing block is inside the scroller. A scroll region left
        static therefore lets its screen-reader text escape and stretch the
        document, and the whole page scrolls sideways for text nobody can see.
      */
      expect(doc, `${fixture} widened the document`).toBeLessThanOrEqual(375)
      expect(body, `${fixture} widened the body`).toBeLessThanOrEqual(375)
    }
  })
})
