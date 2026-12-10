import { useRef, useState } from 'react'
import { RequiredMark, Button, cn } from '../../components/ui'
import { GcashReferenceInput, type GcashReferenceStatus } from '../payments/GcashReferenceInput'
import { formatGcashReference } from '../payments/payments-api'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import { PrintingDialog } from './PrintingDialog'
import { printingApi, type PrintRequest } from './printing-api'

const field = 'mt-2 min-h-11 w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 text-sm text-[var(--sl-text)]'

export function PrintCounterPaymentDialog({
  row,
  onClose,
  onSaved,
}: {
  row: PrintRequest
  onClose: () => void
  onSaved: () => Promise<unknown>
}) {
  const balance = Number(row.balance ?? row.calculated_cost)
  const [method, setMethod] = useState<'Cash' | 'GCash'>('Cash')
  const [amount, setAmount] = useState(balance.toFixed(2))
  const [gcashRef, setGcashRef] = useState('')
  const [refStatus, setRefStatus] = useState<GcashReferenceStatus>('idle')
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const retry = useRef({ payload: '', key: crypto.randomUUID() })
  const saving = useRef(false)

  const amountValid = /^(0|[1-9]\d*)(\.\d{1,2})?$/.test(amount) && Number(amount) > 0 && Number(amount) <= balance
  const gcashValid = method === 'Cash' || (gcashRef.length === 13 && refStatus !== 'duplicate' && refStatus !== 'checking')
  const valid = amountValid && gcashValid

  async function save() {
    if (!valid || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    const payload = JSON.stringify([method, amount, gcashRef, row.row_version])
    if (retry.current.payload !== payload) retry.current = { payload, key: crypto.randomUUID() }
    try {
      await printingApi.cash(row, amount, retry.current.key, {
        paymentMethod: method,
        gcashReference: method === 'GCash' ? gcashRef : undefined,
      })
      notifyPaymentUpdate()
      await onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save. Refresh the bill and try again.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <PrintingDialog
      title={review ? `Review counter ${method} payment` : 'Receive payment at counter'}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <p className="text-sm text-[var(--sl-text-secondary)]">
        Request #{row.request_id} · {row.file_name}
      </p>
      <div className="my-4 flex items-center justify-between rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-4">
        <span className="text-sm text-[var(--sl-text-secondary)]">Remaining balance</span>
        <strong className="text-xl tabular-nums text-[var(--sl-text)]">₱{balance.toFixed(2)}</strong>
      </div>
      {error && (
        <p role="alert" className="mb-4 rounded-[8px] bg-[#b42318] p-3 text-sm text-white">
          {error}
        </p>
      )}
      {!review ? (
        <div className="space-y-4">
          <div role="group" aria-label="Counter payment method" className="grid grid-cols-2 gap-2">
            {(['Cash', 'GCash'] as const).map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={method === option}
                onClick={() => setMethod(option)}
                className={cn(
                  'min-h-[42px] rounded-[6px] border px-3 py-2 text-sm font-semibold transition',
                  method === option
                    ? 'border-[#0b5ea2] bg-[#0b5ea2] text-white'
                    : 'border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)]',
                )}
              >
                {option === 'Cash' ? 'Cash' : 'GCash (Walk-in)'}
              </button>
            ))}
          </div>

          <label className="block text-[13px] font-semibold text-[var(--sl-text)]">
            {method === 'Cash' ? 'Cash received now' : 'GCash amount received'}<RequiredMark />
            <input aria-required="true"
              className={field}
              inputMode="decimal"
              value={amount}
              onChange={e => setAmount(e.target.value)}
            />
          </label>

          {method === 'GCash' ? (
            <GcashReferenceInput
              value={gcashRef}
              onChange={setGcashRef}
              scope="admin"
              disabled={busy}
              onAvailabilityChange={setRefStatus}
              helperText="Check the payer's GCash confirmation on their phone and enter the 13-digit Ref. No."
            />
          ) : null}

          <p className="text-sm text-[var(--sl-text-secondary)]">
            Balance after payment: <strong className="tabular-nums text-[var(--sl-text)]">₱{Math.max(0, balance - Number(amount || 0)).toFixed(2)}</strong>. Transaction fee: ₱0.00.
          </p>

          <Button className="w-full" disabled={!valid} onClick={() => setReview(true)}>
            Review {method} payment
          </Button>
        </div>
      ) : (
        <>
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--sl-text-secondary)]">Method</dt>
              <dd className="font-semibold text-[var(--sl-text)]">{method === 'GCash' ? 'GCash (Walk-in)' : 'Cash'}</dd>
            </div>
            {method === 'GCash' ? (
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--sl-text-secondary)]">GCash Ref #</dt>
                <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">{formatGcashReference(gcashRef)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--sl-text-secondary)]">Amount received</dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text)]">₱{Number(amount).toFixed(2)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-[var(--sl-text-secondary)]">Balance after payment</dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text)]">₱{Math.max(0, balance - Number(amount)).toFixed(2)}</dd>
            </div>
          </dl>
          <p className="mt-4 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm text-[var(--sl-text-secondary)]">
            {method === 'GCash'
              ? 'Confirm that you verified the GCash transfer on the payer’s phone and library GCash account.'
              : 'Confirm that you received this cash before saving.'}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <Button variant="secondary" disabled={busy} onClick={() => setReview(false)}>
              Back
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : `Confirm ${method} received`}
            </Button>
          </div>
        </>
      )}
    </PrintingDialog>
  )
}
