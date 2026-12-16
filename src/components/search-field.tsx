'use client'

import { useEffect, useRef } from 'react'
import { MagnifyingGlass } from '@phosphor-icons/react/dist/ssr/MagnifyingGlass'
import { CONTROL } from '@/components/field-base'

/**
 * The search box that is always on screen.
 *
 * It submits the report's own filter form through the `form` attribute, so one
 * press of Enter carries the dates, category, and account along with the words
 * and nothing has to be kept in sync by hand.
 *
 * `/laporan#cari` is the doorway from other screens: arriving with that hash
 * puts the cursor in the box, so "find a transaction" is one tap from anywhere.
 */
export function SearchField({
  form,
  defaultValue,
}: {
  form: string
  defaultValue: string
}) {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Only while the box is empty: after a search the hash is still in the
    // address, and refocusing would raise the phone keyboard over the results.
    if (window.location.hash === '#cari' && ref.current?.value === '') ref.current.focus()
  }, [])

  return (
    <div className="relative min-w-0 flex-1">
      <MagnifyingGlass
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
      />
      <input
        ref={ref}
        id="cari"
        form={form}
        type="search"
        name="cari"
        maxLength={100}
        defaultValue={defaultValue}
        aria-label="Cari transaksi"
        placeholder="Nama, catatan, akun, atau nominal"
        enterKeyHint="search"
        autoComplete="off"
        // The browser's own clear button is blue and duplicates the chip below.
        className={`${CONTROL} w-full pl-9 [&::-webkit-search-cancel-button]:appearance-none`}
      />
    </div>
  )
}
