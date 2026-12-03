import { SignedMoney } from '@/components/money'
import { AccountMark, CashflowChip, DirectionMark } from '@/components/marks'
import { formatJakarta } from '@/lib/datetime'
import { directionOf, signedDirection } from '@/lib/ledger/direction'
import { SOURCE_LABELS, isBankFact } from '@/lib/ledger/edit'
import { formatIdr } from '@/lib/money'
import type { TransactionDetail } from '@/lib/queries/household'
import type { TableAccount } from '@/components/transaction-table'

/**
 * The row as it stands, before anything is changed about it.
 *
 * A server component holding bigint, so the figures never cross into the form
 * beside it as anything but the digits it posts. What it exists to say is
 * where the row came from: everything a person may and may not do to it
 * follows from that one fact, and a form whose fields are missing without
 * explanation reads as a broken page.
 */

/** How each receipt source (ADR 0012) is named beside its row. */
const RECEIPT_LABELS: Record<string, string> = {
  flip: 'Flip',
  pln: 'PLN',
  esb: 'Struk',
  shopee: 'Shopee',
}

export function EntrySummary({
  detail,
  accounts,
}: {
  detail: TransactionDetail
  accounts: TableAccount[]
}) {
  const { row, parent, fees, receipts } = detail
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const from = row.fromAccountId ? byId.get(row.fromAccountId) : undefined
  const to = row.toAccountId ? byId.get(row.toAccountId) : undefined

  return (
    <section aria-labelledby="ringkasan" className="squircle rounded-md border border-line bg-surface p-4">
      <h2 id="ringkasan" className="sr-only">
        Transaksi ini
      </h2>

      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <DirectionMark direction={directionOf(row.cashflow)} className="translate-y-0.5" />
        <span className="text-sm text-ink">{row.description}</span>
        <SignedMoney
          sen={row.amount}
          direction={signedDirection(row.cashflow)}
          className="text-2xl font-medium"
        />
      </p>

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Pair label="Waktu">{formatJakarta(row.occurredAt, 'datetime')}</Pair>
        <Pair label="Akun">
          {from && to ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <AccountMark name={from.name} kind={from.kind} logo={from.logoUrl} />
              <span className="text-ink-muted">ke</span>
              <AccountMark name={to.name} kind={to.kind} logo={to.logoUrl} />
            </span>
          ) : from || to ? (
            <AccountMark name={(from ?? to)!.name} kind={(from ?? to)!.kind} logo={(from ?? to)!.logoUrl} />
          ) : (
            'Akun tidak dikenal'
          )}
        </Pair>
        <Pair label="Sumber">{SOURCE_LABELS[row.source]}</Pair>
        <Pair label="Jenis">
          <CashflowChip cashflow={row.cashflow} />
        </Pair>
        {parent ? (
          <Pair label="Bagian dari">
            <a
              href={`/transaksi/${parent.id}`}
              className="text-accent underline underline-offset-2"
            >
              {parent.description}
            </a>{' '}
            <span className="tnum font-mono text-ink-muted">{formatIdr(parent.amount)}</span>
          </Pair>
        ) : null}
        {receipts.length > 0 ? (
          <Pair label="Rincian">
            <ul className="space-y-0.5">
              {receipts.map((receipt, index) => (
                <li key={index}>
                  {RECEIPT_LABELS[receipt.source] ?? receipt.source}: {receipt.title}
                  {receipt.body ? <span className="text-ink-muted">, {receipt.body}</span> : null}
                </li>
              ))}
            </ul>
          </Pair>
        ) : null}
        {fees.length > 0 ? (
          <Pair label="Biaya bank">
            {fees.length} baris, {formatIdr(fees.reduce((sum, fee) => sum + fee.amount, 0n))}
          </Pair>
        ) : null}
      </dl>

      {isBankFact(row.source) ? (
        <p className="mt-3 text-xs text-ink-muted">
          Nominal, tanggal, dan akun baris ini fakta dari bank, jadi tidak bisa diubah atau dihapus
          di sini. Kalau satu struk berisi beberapa kategori, pisahkan saja: jumlahnya tetap utuh.
        </p>
      ) : null}
    </section>
  )
}

function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  )
}
