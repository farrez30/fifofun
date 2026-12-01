'use client'

import { useId, useState } from 'react'
import { CONTROL, CONTROL_TEXT, FieldLabel } from '@/components/field-base'
import { normaliseTyped, toInputText } from '@/lib/money/input'

/**
 * Rupiah in, sen out.
 *
 * Written rather than pulled from a component library on purpose. The default
 * look of every popular kit is itself the thing that makes generated
 * interfaces recognisable, and this carries two behaviours a generic input
 * does not: money is held as `bigint` sen and never as a float, and typing is
 * forgiving, because somebody pasting `Rp1.552.574` from a statement should
 * not have to clean it up first.
 *
 * Two things it learned when it moved out of the planner. It re-reads its own
 * value prop, so a saved figure arriving after mount, or a reset, actually
 * shows; the old one seeded its text once and then quietly disagreed with the
 * state it was meant to display. And with `name` it emits a hidden field
 * carrying the amount as plain sen digits, which is the one shape every server
 * action parses.
 */

interface MoneyInputProps {
  label: string
  value: bigint
  onChange: (sen: bigint) => void
  hint?: string
  /** Shown under the field, typically where a figure came from. */
  note?: string
  /** Submits the value as sen digits in a hidden field of this name. */
  name?: string
  /** Accept a comma and up to two decimals. Off by default: nobody budgets in sen. */
  decimals?: boolean
  /**
   * `hero` is the figure a screen exists to take (Catat): the verdict size,
   * 24px, so what was typed can be checked from arm's length.
   */
  size?: 'md' | 'sm' | 'hero'
  /** Keep the label for screen readers only, for a field inside a dense row. */
  hideLabel?: boolean
  className?: string
}

export function MoneyInput({
  label,
  value,
  onChange,
  hint,
  note,
  name,
  decimals = false,
  size = 'md',
  hideLabel = false,
  className = '',
}: MoneyInputProps) {
  const id = useId()
  const [text, setText] = useState(() => toInputText(value, decimals))
  // The value this field last agreed with. Comparing against it rather than
  // against the parsed text is what lets a parent set the amount from outside
  // without fighting whatever is half typed.
  const [known, setKnown] = useState(value)

  if (value !== known) {
    setKnown(value)
    setText(toInputText(value, decimals))
  }

  function handle(raw: string) {
    const typed = normaliseTyped(raw, { decimals })
    setText(typed.text)
    setKnown(typed.sen)
    onChange(typed.sen)
  }

  const compact = size === 'sm'
  const hero = size === 'hero'

  return (
    <div className={`space-y-1.5 ${className}`}>
      <FieldLabel htmlFor={id} hint={hint} visuallyHidden={hideLabel}>
        {label}
      </FieldLabel>
      <div className="relative">
        <span
          aria-hidden="true"
          /*
          `ink-muted`, not `ink-faint`.

          The unit is part of the figure rather than a caption about it: read
          the field aloud and the Rp comes out. It was the caption colour, and
          once the control became a fill rather than a white box that colour
          measured 4,45:1 against it, which is the kind of near miss that only
          shows up on the one surface nobody checked. Moving it a rung answers
          both the number and the meaning.
        */
          className={`pointer-events-none absolute inset-y-0 flex items-center font-mono ${
            hero ? 'left-4 text-xl' : CONTROL_TEXT
          } text-ink-muted ${compact ? 'left-1.5 sm:left-2' : hero ? '' : 'left-3'}`}
        >
          Rp
        </span>
        <input
          id={id}
          type="text"
          inputMode={decimals ? 'decimal' : 'numeric'}
          autoComplete="off"
          value={text}
          onChange={(event) => handle(event.target.value)}
          /*
            The compact field is 144px wide from the small breakpoint up, which
            is the density a row of them wants on a desktop. On a phone it is
            not wide enough to hold what people type into it: at the 16px the
            iOS zoom rule imposes below `sm`, a monthly household budget of
            1.300.000 needs 130px of the 99px it had, and the field showed
            `Rp 1.300.` with no scrollbar and no other sign that the rest was
            still there. A budget you cannot read back is worse than an ugly
            one, and `tnum font-mono` is on this field precisely so figures can
            be checked by eye.
          */
          className={`${
            hero
              ? 'h-16 w-full rounded-sm border border-transparent bg-fill-tertiary pl-14 pr-4 text-2xl font-semibold text-ink transition-colors duration-150 placeholder:text-ink-faint focus:border-accent focus:bg-surface'
              : CONTROL
          } tnum font-mono ${
            compact
              ? 'h-11 w-full pl-7 pr-2 sm:h-10 sm:w-36 sm:pl-8 sm:pr-3'
              : hero
                ? ''
                : 'pl-10'
          }`}
          placeholder="0"
        />
        {/* The visible field carries no name: what the server reads is sen,
            and what a person types is Rupiah with separators in it. */}
        {name ? <input type="hidden" name={name} value={value.toString()} /> : null}
      </div>
      {note ? <p className="text-xs text-ink-muted">{note}</p> : null}
    </div>
  )
}
