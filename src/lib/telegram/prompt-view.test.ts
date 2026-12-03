import { describe, expect, it } from 'vitest'
import {
  packId,
  pageKeyboard,
  parseCallback,
  promptKeyboard,
  promptText,
  unpackId,
  type PromptView,
} from './prompt-view'

const PROMPT = '3f2a1c4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
const CATS = Array.from({ length: 13 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  name: `Kategori ${i}`,
}))

const view: PromptView = {
  promptId: PROMPT,
  kind: 'category',
  amount: 40_175_000n,
  direction: 'out',
  accountName: 'Bank Mandiri',
  description: 'WARUNG <SATE> & CO',
  note: 'makan siang',
  occurredAt: new Date(Date.UTC(2026, 10, 27, 15, 13)),
  details: [{ title: 'Resto Contoh', body: '2 item' }],
  options: CATS.slice(0, 5),
}

const allData = (keyboard: { callback_data: string }[][]) => keyboard.flat().map((b) => b.callback_data)

describe('packed ids', () => {
  it('round-trips a uuid through 22 characters', () => {
    const packed = packId(PROMPT)
    expect(packed).toHaveLength(22)
    expect(unpackId(packed)).toBe(PROMPT)
  })

  it('rejects anything that is not exactly a packed uuid', () => {
    expect(unpackId('short')).toBeNull()
    expect(unpackId('!'.repeat(22))).toBeNull()
  })
})

describe('callback data', () => {
  it('stays within Telegram\'s 64 byte limit on every button', () => {
    for (const data of [...allData(promptKeyboard(view)), ...allData(pageKeyboard(PROMPT, CATS, 1))]) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64)
    }
  })

  it('parses back to the prompt and category on every category button', () => {
    const first = promptKeyboard(view)[0]![0]!
    expect(parseCallback(first.callback_data)).toEqual({ action: 'category', prompt: PROMPT, target: CATS[0]!.id })
  })

  it('reads every action the keyboards produce', () => {
    const actions = [...allData(promptKeyboard(view)), ...allData(promptKeyboard({ ...view, kind: 'account' }))]
      .map((data) => parseCallback(data)?.action)
    expect(new Set(actions)).toEqual(new Set(['category', 'more', 'type', 'skip', 'account', 'spending']))
  })

  it('ignores data it did not write', () => {
    for (const data of [undefined, '', 'c:abc', `c:${packId(PROMPT)}`, `z:${packId(PROMPT)}`, `m:${packId(PROMPT)}:999`]) {
      expect(parseCallback(data)).toBeNull()
    }
  })
})

describe('message text', () => {
  it('escapes what the bank wrote, so Telegram does not reject the message', () => {
    const text = promptText(view)
    expect(text).toContain('WARUNG &lt;SATE&gt; &amp; CO')
    expect(text).not.toContain('<SATE>')
  })

  it('shows amount, account, note, receipt and the Jakarta time', () => {
    const text = promptText(view)
    expect(text).toContain('keluar dari Bank Mandiri')
    expect(text).toContain('Catatan: makan siang')
    expect(text).toContain('Rincian: Resto Contoh, 2 item')
    expect(text).toContain('pukul 22:13')
  })

  it('asks for an account instead of a category on a transfer question', () => {
    expect(promptText({ ...view, kind: 'account' })).toContain('akun mana')
  })
})

describe('category pages', () => {
  it('shows eight per page with next and previous where they exist', () => {
    const first = pageKeyboard(PROMPT, CATS, 0)
    const second = pageKeyboard(PROMPT, CATS, 1)
    const names = (k: typeof first) => k.flat().map((b) => b.text)
    expect(names(first).filter((n) => n.startsWith('Kategori'))).toHaveLength(8)
    expect(names(first)).toContain('Berikutnya')
    expect(names(first)).not.toContain('Sebelumnya')
    expect(names(second).filter((n) => n.startsWith('Kategori'))).toHaveLength(5)
    expect(names(second)).toContain('Sebelumnya')
    expect(names(second)).not.toContain('Berikutnya')
  })

  it('clamps a page past the end to the last page', () => {
    expect(pageKeyboard(PROMPT, CATS, 7)).toEqual(pageKeyboard(PROMPT, CATS, 1))
  })
})
