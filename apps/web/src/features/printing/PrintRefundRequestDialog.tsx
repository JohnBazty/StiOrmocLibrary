import { useRef, useState, type FormEvent } from 'react'
import { Button, FormField, LumoDialog, NoticeBanner } from '../../components/ui'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import { printingRefundsApi, type PrintRequest } from './printing-api'

type Props = {
  request: PrintRequest
  onClose: () => void
  onSubmitted: () => Promise<unknown> | void
}

function makeRequestKey() {
  return globalThis.crypto?.randomUUID?.() ?? `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`
}

export function PrintRefundRequestDialog({ request, onClose, onSubmitted }: Props) {
  const [method, setMethod] = useState<'Cash' | 'GCash'>('Cash')
  const [gcashName, setGcashName] = useState(request.full_name ?? '')
  const [gcashMobile, setGcashMobile] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestKey = useRef(makeRequestKey())

  const refundable = Number(request.amount_paid ?? request.calculated_cost)
  const cleanMobile = gcashMobile.replace(/\D/g, '').slice(0, 11)
  const mobileValid = /^09[0-9]{9}$/.test(cleanMobile)
  const trimmedReason = reason.trim()
  const trimmedName = gcashName.trim()

  const canSubmit =
    !busy &&
    trimmedReason.length >= 10 &&
    trimmedReason.length <= 1000 &&
    (method === 'Cash' || (trimmedName.length >= 1 && mobileValid))

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError('')
    try {
      await printingRefundsApi.borrowerRequest(request.request_id, {
        refundMethod: method,
        reason: trimmedReason,
        ...(method === 'GCash' ? { recipientGcashName: trimmedName, recipientGcashMobile: cleanMobile } : {}),
        requestKey: requestKey.current,
      })
      notifyPaymentUpdate()
      await onSubmitted()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your refund request could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <LumoDialog
      eyebrow={`Print request #${request.request_id}`}
      title="Request a printing refund"
      description="Your print job will pause immediately while the Librarian reviews your refund request."
      busy={busy}
      onClose={() => !busy && onClose()}
    >
      <div className="mb-4 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
        <p className="font-semibold text-[var(--sl-text-header)]">{request.file_name}</p>
        <p className="mt-1 font-bold tabular-nums text-[var(--sl-text-header)]">
          Refundable amount: ₱{refundable.toFixed(2)}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}

        <div className="space-y-1.5">
          <p className="text-[13px] font-semibold text-[var(--sl-text-header)]">How would you like to receive your refund?</p>
          <div role="group" aria-label="Refund method" className="grid grid-cols-2 gap-2">
            {(
              [
                ['Cash', 'Cash at counter'],
                ['GCash', 'GCash refund'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={method === value}
                disabled={busy}
                onClick={() => setMethod(value)}
                className={`min-h-[44px] rounded-[6px] border px-3 py-2 text-sm font-semibold transition sm:min-h-[40px] ${
                  method === value
                    ? 'border-[#0b5ea2] bg-[#0b5ea2] text-white'
                    : 'border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {method === 'GCash' ? (
          <div className="space-y-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5">
            <FormField
              id="refund-gcash-name"
              label="Recipient GCash name"
              required
              error={gcashName.length > 0 && trimmedName.length < 1 ? 'Enter the GCash account name.' : undefined}
            >
              <input aria-required="true"
                id="refund-gcash-name"
                type="text"
                maxLength={120}
                value={gcashName}
                disabled={busy}
                onChange={e => setGcashName(e.target.value)}
                placeholder="Name registered on your GCash account"
                className="sl-input"
              />
            </FormField>

            <FormField
              id="refund-gcash-mobile"
              label="Recipient GCash mobile"
              required
              error={
                gcashMobile.length > 0 && !mobileValid
                  ? 'Enter an 11-digit mobile number starting with 09 (e.g., 09171234567).'
                  : undefined
              }
              helperText="Your number is masked in staff lists and shown only to the Librarian sending your refund."
            >
              <input aria-required="true"
                id="refund-gcash-mobile"
                type="tel"
                inputMode="numeric"
                maxLength={11}
                value={cleanMobile}
                disabled={busy}
                aria-invalid={gcashMobile.length > 0 && !mobileValid}
                onChange={e => setGcashMobile(e.target.value)}
                placeholder="09XXXXXXXXX"
                className="sl-input font-mono tabular-nums"
              />
            </FormField>
          </div>
        ) : (
          <p className="text-xs text-[var(--sl-text-secondary)]">
            Bring your STI Student or Employee ID to the library counter once your refund is approved.
          </p>
        )}

        <FormField
          id="refund-reason"
          label="Reason for refund"
          required
          error={
            reason.length > 0 && trimmedReason.length < 10
              ? `Enter at least 10 characters (${10 - trimmedReason.length} more needed).`
              : undefined
          }
        >
          <textarea aria-required="true"
            id="refund-reason"
            rows={3}
            maxLength={1000}
            value={reason}
            disabled={busy}
            aria-invalid={reason.length > 0 && trimmedReason.length < 10}
            onChange={e => setReason(e.target.value)}
            placeholder="Explain why you are requesting a refund (at least 10 characters)"
            className="sl-input h-24 py-2"
          />
        </FormField>
        <p className="text-right text-xs tabular-nums text-[var(--sl-text-muted)]">
          {trimmedReason.length} / 1000 characters
        </p>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Keep print request
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {busy ? 'Submitting…' : 'Submit refund request'}
          </Button>
        </div>
      </form>
    </LumoDialog>
  )
}
