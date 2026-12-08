import { useId, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, Upload } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Button, LumoDialog, NoticeBanner } from '../../components/ui'
import { GcashReferenceInput, type GcashReferenceStatus } from './GcashReferenceInput'
import { notifyPaymentUpdate } from './payment-updates'
import {
  formatGcashReference,
  gcashApi,
  mockGcashApi,
  paymentMoney,
  type GcashOptions,
} from './payments-api'

type Props = {
  options: GcashOptions
  onClose: () => void
  onSubmitted: () => Promise<unknown> | void
}

const MAX_BYTES = 3 * 1024 * 1024

function extractThirteenDigits(text: string): string {
  const match = text.match(/\b(\d{13})\b/) ?? text.match(/(\d{13})/)
  return match ? match[1] : ''
}

export function UploadPaymentReceiptDialog({ options, onClose, onSubmitted }: Props) {
  const fileId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const requestKeyRef = useRef<string>(crypto.randomUUID())

  const pendingRef = options.pendingMockCheckout?.gcashReference ?? ''
  const [gcashReference, setGcashReference] = useState(pendingRef)
  const [refAutoDetected, setRefAutoDetected] = useState(Boolean(pendingRef))
  const [editingRef, setEditingRef] = useState(false)
  const [refStatus, setRefStatus] = useState<GcashReferenceStatus>(pendingRef ? 'available' : 'idle')
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function handleFilePick(file: File | null) {
    setFileError('')
    setSubmitError('')
    if (!file) {
      setReceiptFile(null)
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setFileError('Choose a PNG or JPEG image of your GCash receipt.')
      setReceiptFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (file.size > MAX_BYTES) {
      setFileError('The receipt image must be 3 MB or smaller.')
      setReceiptFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setReceiptFile(file)
    if (!gcashReference) {
      const fromName = extractThirteenDigits(file.name)
      if (fromName) {
        setGcashReference(fromName)
        setRefAutoDetected(true)
        setRefStatus('available')
      }
    }
  }

  const canSubmit =
    !submitting &&
    Boolean(receiptFile) &&
    !fileError &&
    gcashReference.length === 13 &&
    refStatus !== 'duplicate' &&
    refStatus !== 'checking'

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit || !receiptFile) return
    setSubmitting(true)
    setSubmitError('')
    try {
      if (
        options.pendingMockCheckout &&
        options.pendingMockCheckout.gcashReference === gcashReference
      ) {
        await mockGcashApi.sendToAdmin(options.pendingMockCheckout.checkoutId)
      } else {
        await gcashApi.submit({
          kind: options.kind,
          targetId: options.targetId,
          gcashReference,
          requestKey: requestKeyRef.current,
          receipt: receiptFile,
        })
      }
      notifyPaymentUpdate()
      await onSubmitted()
      onClose()
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'Your receipt could not be uploaded. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <LumoDialog
      eyebrow="Proof of payment"
      title="Upload payment receipt"
      description="Upload a PNG or JPEG screenshot of your GCash receipt so library staff can verify your payment."
      size="md"
      busy={submitting}
      onClose={() => !submitting && onClose()}
    >
      <form onSubmit={event => void handleSubmit(event)} className="space-y-4" noValidate>
        <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3.5 py-2.5 text-sm">
          <span className="truncate font-medium text-[var(--sl-text)]">{options.description}</span>
          <strong className="shrink-0 tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
            {paymentMoney(options.remainingCentavos)}
          </strong>
        </div>

        {submitError ? <NoticeBanner tone="error">{submitError}</NoticeBanner> : null}

        <div className="space-y-2">
          <label htmlFor={fileId} className="block text-[13px] font-semibold text-[var(--sl-text)]">
            Receipt image (PNG or JPEG) <span className="text-[#b42318]" aria-hidden="true">*</span>
          </label>
          <input
            ref={fileInputRef}
            id={fileId}
            type="file"
            accept="image/png,image/jpeg"
            disabled={submitting}
            onChange={event => handleFilePick(event.target.files?.[0] ?? null)}
            className="block w-full cursor-pointer rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] file:mr-3 file:rounded-[6px] file:border-0 file:bg-[#0b5ea2]/12 file:px-3 file:py-1.5 file:text-xs font-semibold file:text-[#0b5ea2] hover:file:bg-[#0b5ea2]/20 dark:file:bg-[#0b5ea2]/35 dark:file:text-[#bfdbfe]"
          />
          <p className="text-xs text-[var(--sl-text-secondary)]">
            PNG or JPEG up to 3 MB.
          </p>
          {fileError ? (
            <p role="alert" className="text-[13px] text-[#991b1b] dark:text-[#fca5a5]">
              {fileError}
            </p>
          ) : null}
          <SelectedFilePreview
            file={receiptFile}
            disabled={submitting}
            removeLabel="Remove receipt image"
            onRemove={() => {
              setReceiptFile(null)
              setFileError('')
              if (fileInputRef.current) fileInputRef.current.value = ''
            }}
          />
        </div>

        {refAutoDetected && !editingRef && gcashReference.length === 13 ? (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#bbf7d0] bg-[#f0fdf4] px-3.5 py-2.5 text-xs text-[#166534] dark:border-[rgba(74,222,128,0.35)] dark:bg-[rgba(22,101,52,0.22)] dark:text-[#86efac]">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>
                Ref. No. detected:{' '}
                <strong className="font-mono">{formatGcashReference(gcashReference)}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEditingRef(true)}
              className="font-semibold underline"
            >
              Change
            </button>
          </div>
        ) : (
          <GcashReferenceInput
            value={gcashReference}
            onChange={val => {
              setGcashReference(val)
              setRefAutoDetected(false)
            }}
            scope="user"
            disabled={submitting}
            onAvailabilityChange={setRefStatus}
          />
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-[var(--sl-border)] pt-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose} className="min-h-[44px] w-full sm:min-h-[38px] sm:w-auto">
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit} className="min-h-[44px] w-full sm:min-h-[38px] sm:w-auto">
            <Upload size={15} aria-hidden="true" />
            {submitting ? 'Uploading…' : 'Upload receipt'}
          </Button>
        </div>
      </form>
    </LumoDialog>
  )
}
