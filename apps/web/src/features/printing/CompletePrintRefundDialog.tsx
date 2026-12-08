import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, Download, Eye, EyeOff, ShieldAlert, Smartphone, Upload } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Button, FormField, LumoDialog, NoticeBanner, cn } from '../../components/ui'
import { GcashReferenceInput, type GcashReferenceStatus } from '../payments/GcashReferenceInput'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import { formatGcashReference, gcashApi, receiptDeliveryApi } from '../payments/payments-api'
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
  const [gcashMode, setGcashMode] = useState<'mock' | 'manual'>('mock')
  const [mockMobile, setMockMobile] = useState('')
  const [mockPin, setMockPin] = useState('')
  const [showMockPin, setShowMockPin] = useState(false)
  const [completedMock, setCompletedMock] = useState<{
    refundId: string
    refundNumber: string
    gcashRefundReference: string
    refundAmountPhp: number
  } | null>(null)
  const [downloading, setDownloading] = useState<'png' | 'pdf' | null>(null)
  const mockRequestKeyRef = useRef<string>(crypto.randomUUID())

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
    if (refund.refundMethod === 'GCash') {
      void gcashApi
        .getConfig()
        .then(cfg => {
          if (!active) return
          if (cfg.mobile_number) setMockMobile(cfg.mobile_number)
          if (cfg.checkout_mode === 'ManualReceipt') setGcashMode('manual')
        })
        .catch(() => undefined)
    }
    return () => {
      active = false
    }
  }, [refund.refundId, refund.refundMethod])

  const isGcash = detail.refundMethod === 'GCash'
  const isMockGcash = isGcash && gcashMode === 'mock'
  const mockMobileValid = /^09\d{9}$/.test(mockMobile)
  const mockPinValid = /^\d{4}$/.test(mockPin)
  const canComplete =
    !busy &&
    (isGcash
      ? isMockGcash
        ? mockMobileValid && mockPinValid
        : gcashRef.length === 13 && gcashStatus !== 'duplicate' && gcashStatus !== 'checking' && Boolean(proofFile) && !fileError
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
      if (isMockGcash) {
        const submittedPin = mockPin
        setMockPin('')
        setShowMockPin(false)
        const result = await printingRefundsApi.adminMockGcashComplete(detail.refundId, {
          mobileNumber: mockMobile,
          pin: submittedPin,
          note: note.trim() || undefined,
          sendReceiptToUser: sendReceipt,
          deliveryChannel: sendReceipt && sendEmail && emailConfigured ? 'Both' : 'InApp',
          requestKey: mockRequestKeyRef.current,
        })
        notifyPaymentUpdate()
        await onCompleted()
        setCompletedMock({
          refundId: result.refundId,
          refundNumber: result.refundNumber,
          gcashRefundReference: result.gcashRefundReference,
          refundAmountPhp: result.refundAmountPhp,
        })
        return
      }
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

      {completedMock ? (
        <div className="space-y-4">
          <NoticeBanner tone="success" title="Mock GCash refund completed & receipt sent">
            <p>
              Refund <strong>{completedMock.refundNumber}</strong> for{' '}
              <strong>₱{Number(completedMock.refundAmountPhp).toFixed(2)}</strong> is completed (Mock GCash Ref.{' '}
              <span className="font-mono font-semibold">{formatGcashReference(completedMock.gcashRefundReference)}</span>).
            </p>
          </NoticeBanner>

          <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3">
            <img
              src={printingRefundsApi.proofImageUrl(completedMock.refundId, true)}
              alt={`Mock GCash refund receipt ${completedMock.gcashRefundReference}`}
              className="max-h-72 w-auto rounded object-contain"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={downloading !== null}
              onClick={async () => {
                setDownloading('png')
                try {
                  await printingRefundsApi.downloadProofPng(completedMock.refundId, completedMock.refundNumber, true)
                } finally {
                  setDownloading(null)
                }
              }}
            >
              <Download size={15} aria-hidden="true" />
              {downloading === 'png' ? 'Downloading PNG…' : 'Download GCash refund receipt (PNG)'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={downloading !== null}
              onClick={async () => {
                setDownloading('pdf')
                try {
                  await printingRefundsApi.downloadPdf(completedMock.refundId, completedMock.refundNumber, true)
                } finally {
                  setDownloading(null)
                }
              }}
            >
              <Download size={15} aria-hidden="true" />
              {downloading === 'pdf' ? 'Downloading PDF…' : 'Download refund record (PDF)'}
            </Button>
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}

        {isGcash ? (
          <>
            <div
              role="tablist"
              aria-label="GCash refund payout mode"
              className="grid grid-cols-2 gap-1.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={gcashMode === 'mock'}
                disabled={busy}
                onClick={() => setGcashMode('mock')}
                className={cn(
                  'min-h-[38px] rounded-[6px] px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
                  gcashMode === 'mock'
                    ? 'bg-[#0b5ea2] text-white shadow-sm'
                    : 'text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]',
                )}
              >
                Mock GCash Pay (Number + PIN)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={gcashMode === 'manual'}
                disabled={busy}
                onClick={() => {
                  setMockPin('')
                  setShowMockPin(false)
                  setGcashMode('manual')
                }}
                className={cn(
                  'min-h-[38px] rounded-[6px] px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
                  gcashMode === 'manual'
                    ? 'bg-[#0b5ea2] text-white shadow-sm'
                    : 'text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]',
                )}
              >
                Manual Ref + Screenshot
              </button>
            </div>

            {isMockGcash ? (
              <div className="space-y-3 rounded-[8px] border border-[#0b5ea2]/25 bg-[#0b5ea2]/5 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-[#FFF200] px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-[#132a3f]">
                    MOCK GCASH REFUND — PRACTICE ONLY
                  </span>
                  <span className="text-xs text-[var(--sl-text-secondary)]">
                    Generates a Mock GCash Refund Receipt PNG automatically
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField
                    id="mock-refund-mobile"
                    label="Library mock GCash mobile number"
                    required
                    helperText="11-digit number starting with 09."
                  >
                    <div className="relative">
                      <Smartphone
                        size={15}
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sl-text-secondary)]"
                      />
                      <input
                        id="mock-refund-mobile"
                        type="tel"
                        inputMode="numeric"
                        maxLength={11}
                        placeholder="09170000001"
                        value={mockMobile}
                        disabled={busy}
                        onChange={e => setMockMobile(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        className="sl-input pl-9 font-mono tabular-nums"
                      />
                    </div>
                  </FormField>

                  <FormField
                    id="mock-refund-pin"
                    label="4-digit mock PIN"
                    required
                    helperText="Practice only — never stored or logged."
                  >
                    <div className="relative">
                      <input
                        id="mock-refund-pin"
                        type={showMockPin ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        placeholder="••••"
                        value={mockPin}
                        disabled={busy}
                        onChange={e => setMockPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        className="sl-input pr-10 font-mono tracking-[0.35em]"
                      />
                      <button
                        type="button"
                        aria-label={showMockPin ? 'Hide mock PIN' : 'Show mock PIN'}
                        onClick={() => setShowMockPin(prev => !prev)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--sl-text-secondary)] hover:text-[var(--sl-text)]"
                      >
                        {showMockPin ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                      </button>
                    </div>
                  </FormField>
                </div>

                <div className="flex items-start gap-2 text-xs text-[#92400e] dark:text-[#fcd34d]">
                  <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Never enter a real GCash MPIN. Mock PINs are checked in memory only.</span>
                </div>
              </div>
            ) : (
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
            )}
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
            {busy
              ? 'Completing…'
              : isMockGcash
                ? `Pay refund ₱${Number(detail.refundAmountPhp).toFixed(2)} with Mock GCash & send receipt`
                : 'Complete refund'}
          </Button>
        </div>
      </form>
      )}
    </LumoDialog>
  )
}
