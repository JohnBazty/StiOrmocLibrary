import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Upload } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Button, FormField, LumoDialog, NoticeBanner } from '../../components/ui'
import { GcashReferenceInput, type GcashReferenceStatus } from '../payments/GcashReferenceInput'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import { receiptDeliveryApi } from '../payments/payments-api'
import { printingRefundsApi, type PrintingRefund } from './printing-api'

type Props = {
  refund: PrintingRefund
  onClose: () => void
  onCompleted: () => Promise<unknown> | void
}

const MAX_PROOF_BYTES = 3 * 1024 * 1024

export function CompletePrintRefundDialog({ refund, onClose, onCompleted }: Props) {
  const [detail, setDetail] = useState<PrintingRefund>(refund)
  const [gcashRef, setGcashRef] = useState('')
  const [gcashStatus, setGcashStatus] = useState<GcashReferenceStatus>('idle')
  const [proofFile, setProofFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState('')
  const [cashConfirmed, setCashConfirmed] = useState(false)
  const [note, setNote] = useState('')
  const [sendReceipt, setSendReceipt] = useState(true)
  const [sendEmail, setSendEmail] = useState(false)
  const [emailConfigured, setEmailConfigured] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void printingRefundsApi
      .adminGet(refund.refundId)
      .then(full => {
        if (active) setDetail(full)
      })
      .catch(() => undefined)
    void receiptDeliveryApi
      .capabilities()
      .then(cap => {
        if (active) setEmailConfigured(Boolean(cap.emailConfigured))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [refund.refundId])

  const isGcash = detail.refundMethod === 'GCash'
  const canComplete =
    !busy &&
    (isGcash
      ? gcashRef.length === 13 && gcashStatus !== 'duplicate' && gcashStatus !== 'checking' && Boolean(proofFile) && !fileError
      : cashConfirmed)

  function handleFileChange(file: File | null) {
    setFileError('')
    if (!file) {
      setProofFile(null)
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setFileError('Choose a PNG or JPEG screenshot.')
      setProofFile(null)
      return
    }
    if (file.size > MAX_PROOF_BYTES) {
      setFileError('The screenshot must not exceed 3 MB.')
      setProofFile(null)
      return
    }
    setProofFile(file)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canComplete) return
    setBusy(true)
    setError('')
    try {
      await printingRefundsApi.adminComplete(detail.refundId, {
        note: note.trim() || undefined,
        ...(isGcash ? { gcashRefundReference: gcashRef, proof: proofFile } : {}),
        sendReceipt,
        deliveryChannel: sendReceipt && sendEmail && emailConfigured ? 'Both' : 'InApp',
      })
      notifyPaymentUpdate()
      await onCompleted()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The printing refund could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <LumoDialog
      eyebrow={`Print request #${detail.requestId} · ${detail.refundMethod} refund`}
      title="Complete printing refund"
      description="Cancels the print job, keeps the original payment receipt archived, and deducts this amount from net printing revenue."
      size="lg"
      busy={busy}
      onClose={() => !busy && onClose()}
    >
      <dl className="mb-4 grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Borrower</dt>
          <dd className="font-semibold text-[var(--sl-text-header)]">{detail.studentName || 'Borrower'}</dd>
          <dd className="font-mono text-xs text-[var(--sl-text-muted)]">{detail.schoolId}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Refund amount</dt>
          <dd className="text-base font-bold tabular-nums text-[var(--sl-text-header)]">
            ₱{Number(detail.refundAmountPhp).toFixed(2)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Method &amp; recipient</dt>
          <dd className="font-semibold text-[var(--sl-text-header)]">{detail.refundMethod}</dd>
          {isGcash ? (
            <dd className="font-mono text-xs text-[var(--sl-text-secondary)]">
              {detail.recipientGcashName} · {detail.recipientGcashMobile ?? detail.recipientGcashMobileMasked}
            </dd>
          ) : null}
        </div>
      </dl>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}

        {isGcash ? (
          <>
            <GcashReferenceInput
              value={gcashRef}
              onChange={setGcashRef}
              scope="admin"
              disabled={busy}
              label="13-digit GCash refund reference"
              helperText="Enter the 13-digit Ref. No. after sending the refund from the library GCash phone."
              onAvailabilityChange={setGcashStatus}
            />

            <FormField
              id="refund-proof-upload"
              label="GCash refund receipt screenshot"
              required
              error={fileError || undefined}
              helperText="Upload the PNG or JPEG confirmation screenshot (maximum 3 MB)."
            >
              <label
                htmlFor="refund-proof-upload"
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-dashed border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] px-4 py-2 text-sm font-semibold text-[#0b5ea2] hover:bg-[var(--sl-bg-hover)] sm:min-h-[40px]"
              >
                <Upload size={16} aria-hidden="true" />
                {proofFile ? 'Choose another screenshot' : 'Choose refund screenshot'}
              </label>
              <input
                id="refund-proof-upload"
                type="file"
                accept="image/png,image/jpeg"
                disabled={busy}
                className="sr-only"
                onChange={e => handleFileChange(e.target.files?.[0] ?? null)}
              />
            </FormField>

            <SelectedFilePreview
              file={proofFile}
              disabled={busy}
              removeLabel="Remove refund screenshot"
              onRemove={() => {
                setProofFile(null)
                setFileError('')
              }}
            />
          </>
        ) : (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
            <input
              type="checkbox"
              checked={cashConfirmed}
              disabled={busy}
              onChange={e => setCashConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#0b5ea2]"
            />
            <span className="font-medium text-[var(--sl-text-header)]">
              I verified the borrower&apos;s STI School ID and handed back ₱{Number(detail.refundAmountPhp).toFixed(2)} in cash.
            </span>
          </label>
        )}

        <FormField id="refund-complete-note" label="Counter handoff / transfer note" helperText="Optional (up to 500 characters).">
          <input
            id="refund-complete-note"
            type="text"
            maxLength={500}
            value={note}
            disabled={busy}
            onChange={e => setNote(e.target.value)}
            placeholder="e.g., Returned at counter after ID check"
            className="sl-input"
          />
        </FormField>

        <div className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={sendReceipt}
              disabled={busy}
              onChange={e => setSendReceipt(e.target.checked)}
              className="h-4 w-4 accent-[#0b5ea2]"
            />
            <span className="font-semibold text-[var(--sl-text-header)]">Send refund proof receipt to user</span>
          </label>
          {sendReceipt ? (
            <label className="ml-6 flex items-center gap-2 text-xs text-[var(--sl-text-secondary)]">
              <input
                type="checkbox"
                checked={sendEmail && emailConfigured}
                disabled={busy || !emailConfigured}
                onChange={e => setSendEmail(e.target.checked)}
                className="h-4 w-4 accent-[#0b5ea2]"
              />
              <span>
                Also send to school email
                {!emailConfigured ? ' (school email sender is not configured on this server)' : ''}
              </span>
            </label>
          ) : null}
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canComplete}>
            <CheckCircle2 size={15} aria-hidden="true" />
            {busy ? 'Completing…' : 'Complete refund'}
          </Button>
        </div>
      </form>
    </LumoDialog>
  )
}
