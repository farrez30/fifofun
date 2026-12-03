'use client'

import { useActionState, useId, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { BUTTON_PRIMARY, CONTROL, CONTROL_INLINE, FieldLabel, FieldRow } from '@/components/field-base'
import { DirectionMark } from '@/components/marks'
import { MoneyInput } from '@/components/money-input'
import { directionOf, type Direction } from '@/lib/ledger/direction'
import { optionGroups } from '@/lib/ledger/settings'
import type { CashflowType } from '@/lib/ledger/types'
import { AccountChips, CHIP_RADIO, type AccountOption } from './account-chips'
import { recordEntry } from './actions'
import type { ActionResult } from '@/lib/actions'
import { useActionToast } from '@/components/use-action-toast'

/**
 * Typing a transaction the bank never saw.
 *
 * The direction is chosen first, and everything below follows from it: which
 * categories exist, whether one account is picked or two. That order is the
 * point. The old way round, category first, meant reading a list of fifty
 * names to find the six that could apply to money coming in.
 *
 * Nothing here decides the cashflow. The server reads it from the category
 * row, so this is a filter over what can be chosen rather than a claim about
 * what will be written.
 */

export interface CategoryOption {
  id: string
  name: string
  cashflow: CashflowType
  /** Set when this sits inside a group; a group itself is never offered. */
  parentId: string | null
  /** One sentence saying what belongs here, read out under the picker. */
  description?: string | null
}

interface Props {
  accounts: AccountOption[]
  categories: CategoryOption[]
  defaults: { date: string; time: string }
  /** Generated on the server, so the first render matches and a resubmit is safe. */
  entryKey: string
}

/*
  The picked direction takes the colour of its side: the same red and mint the
  budget uses for over and under, and the accent for money that only moves.
  Only here, where the colour says which side is chosen; an amount elsewhere
  is never coloured by its direction alone.
*/
/* Five chips fit two rows on a phone; past that the rest fold away. */
const SHOWN = 5

const DIRECTION_CHOICES: { value: Direction; label: string; picked: string }[] = [
  { value: 'out', label: 'Keluar', picked: 'has-checked:border-over has-checked:bg-over-wash' },
  { value: 'in', label: 'Masuk', picked: 'has-checked:border-under has-checked:bg-under-wash' },
  { value: 'neither', label: 'Antar akun', picked: 'has-checked:border-accent has-checked:bg-accent-wash' },
]

export function EntryForm({ accounts, categories, defaults, entryKey }: Props) {
  const [direction, setDirection] = useState<Direction>('out')
  const [amount, setAmount] = useState(0n)
  const [clientId, setClientId] = useState(entryKey)
  const [categoryId, setCategoryId] = useState('')

  const [result, action, pending] = useActionState<ActionResult | null, FormData>(
    async (previous, formData) => {
      const outcome = await recordEntry(previous, formData)
      if (outcome.ok) {
        // A fresh key only after the row is known to be saved: a second press
        // before that reuses this one and is answered as already saved.
        setClientId(crypto.randomUUID())
        setAmount(0n)
        setCategoryId('')
      }
      return outcome
    },
    null,
  )
  useActionToast(result, pending)

  const fieldErrors = result && !result.ok ? (result.fieldErrors ?? {}) : {}

  const allowed = categories.filter((category) => directionOf(category.cashflow) === direction)
  const chosen = allowed.find((category) => category.id === categoryId)
  const grouped = optionGroups(allowed)

  const ids = {
    category: useId(),
    description: useId(),
    date: useId(),
    time: useId(),
    note: useId(),
    kamus: useId(),
  }

  return (
    /*
      Keyed by the entry key, which changes only after a save. React resets a
      form once its action finishes, and a reset puts every radio back to the
      one it was first rendered with: the direction chips showed "Keluar" while
      state, and the account fields under them, still said "Antar akun". A new
      form built from state cannot disagree with it, and the direction a
      person picked stays picked for the next entry.

      The reset itself is cancelled. It also ran after a refused save, and
      emptied the description, date, time, note and category while the
      amount, held in state, stayed: a person corrected one field and had to
      retype four. After a save the new key gives a fresh form anyway.
    */
    <form
      key={clientId}
      action={action}
      onReset={(event) => event.preventDefault()}
      noValidate
      className="space-y-5"
    >

      <input type="hidden" name="clientId" value={clientId} />

      <fieldset>
        <legend className="text-sm font-medium text-ink">Arah uang</legend>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {DIRECTION_CHOICES.map((choice) => (
            <label
              key={choice.value}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border border-line bg-paper px-3 text-sm text-ink transition-colors duration-150 hover:border-line-strong ${choice.picked}`}
            >
              <input
                type="radio"
                name="direction"
                value={choice.value}
                checked={direction === choice.value}
                onChange={() => setDirection(choice.value)}
                className={`${CHIP_RADIO} accent-[var(--color-accent)]`}
              />
              <DirectionMark direction={choice.value} />
              {choice.label}
            </label>
          ))}
        </div>
      </fieldset>

      {/* First, and the largest thing on the screen: the amount is what
          somebody came to record, and the rest is choosing among a few. Sen
          allowed: a bank row like Rp121.252,29 only pairs with its manual copy
          on the exact amount, and a rounded one would be counted twice. */}
      <MoneyInput
        name="amount"
        label="Nominal"
        size="hero"
        value={amount}
        onChange={setAmount}
        decimals
      />

      {/* Keyed by direction so a pick left over from the other one is dropped
          rather than submitted against a cashflow that cannot hold it. */}
      {direction === 'neither' ? (
        <div key="transfer" className="space-y-4">
          <AccountChips name="fromAccountId" legend="Dari akun" accounts={accounts} showFirst={SHOWN} />
          <AccountChips
            name="toAccountId"
            legend="Ke akun"
            accounts={accounts}
            defaultValue={accounts[1]?.id}
            showFirst={SHOWN}
          />
        </div>
      ) : (
        <AccountChips
          key={direction}
          name="accountId"
          legend={direction === 'in' ? 'Ke akun' : 'Dari akun'}
          accounts={accounts}
          showFirst={SHOWN}
        />
      )}

      {/*
        A grouped card for the four remaining fields, in place of the four
        stacked label-above-control pairs this used to be. Kategori's kamus
        sentence moves to a footer under the card, the idiom every other
        FieldRow form in this app now uses, and the placeholder shortens to
        `Pilih kategori`: the optgroup headings already say which direction
        each group belongs to, and the longer sentences overran the row's
        control column on a phone.
      */}
      <div className="rows-inset squircle rounded-md border border-line bg-surface">
        <FieldRow htmlFor={ids.category} label="Kategori" invalid={fieldErrors.categoryId}>
          <select
            id={ids.category}
            key={direction}
            name="categoryId"
            required
            defaultValue=""
            onChange={(event) => setCategoryId(event.target.value)}
            aria-describedby={chosen?.description ? ids.kamus : undefined}
            aria-invalid={fieldErrors.categoryId ? true : undefined}
            className={CONTROL_INLINE}
          >
            <option value="" disabled>
              Pilih kategori
            </option>
            {grouped.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.options.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </FieldRow>

        <FieldRow htmlFor={ids.description} label="Keterangan" invalid={fieldErrors.description}>
          <input
            id={ids.description}
            type="text"
            name="description"
            required
            maxLength={140}
            placeholder="Makan siang"
            aria-invalid={fieldErrors.description ? true : undefined}
            className={CONTROL_INLINE}
          />
        </FieldRow>

        <FieldRow htmlFor={ids.date} label="Tanggal" invalid={fieldErrors.date}>
          <input
            id={ids.date}
            type="date"
            name="date"
            required
            defaultValue={defaults.date}
            aria-invalid={fieldErrors.date ? true : undefined}
            className={CONTROL_INLINE}
          />
        </FieldRow>

        <FieldRow htmlFor={ids.time} label="Jam" invalid={fieldErrors.time}>
          <input
            id={ids.time}
            type="time"
            name="time"
            required
            defaultValue={defaults.time}
            aria-invalid={fieldErrors.time ? true : undefined}
            className={CONTROL_INLINE}
          />
        </FieldRow>
      </div>

      {/* The name is a label; the sentence is the rule. Read out for the
          chosen category so the tie-break is beside the decision, not in a
          settings page nobody has open while typing. */}
      {chosen?.description ? (
        <div className="px-4">
          <p id={ids.kamus} data-kamus className="text-xs text-ink-muted">
            {chosen.description}
          </p>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <FieldLabel htmlFor={ids.note} hint="Boleh dikosongkan.">
          Catatan
        </FieldLabel>
        <textarea
          id={ids.note}
          name="note"
          rows={2}
          maxLength={500}
          className={`${CONTROL} h-auto py-2`}
        />
      </div>

      <Submit />
    </form>
  )
}

function Submit() {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      aria-busy={pending}
      className={BUTTON_PRIMARY}
    >
      {pending ? 'Menyimpan' : 'Simpan'}
    </button>
  )
}
