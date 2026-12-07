import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Mail, Send, Upload } from 'lucide-react'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { Button, FormField, LumoDialog, NoticeBanner } from '../../components/ui'
import { fineDate } from '../fines/fine-format'
import {
  formatGcashReference,
  paymentMoney,
  receiptDeliveryApi,
  type ReceiptDelivery,
  type ReceiptDeliveryKind,
} from './payments-api'

type Props = {
  receiptKind: ReceiptDeliveryKind
  receiptId: number | string
  recipientName: string
  recipientSchoolId?: string | null
  recordNumber: string
  amountCentavos: number
  gcashReference?: string | null
  onClose: () => void
  onSent?: (delivery: ReceiptDelivery) => Promise<unknown> | void
}

const MAX_PROOF_BYTES = 3 * 1024 * 1024

function makeRequestKey() {
  return globalThis.crypto?.randomUUID?.() ?? `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`
}

export function SendReceiptProofDialog({
  receiptKind,
  receiptId,
  recipientName,
  recipientSchoolId,
  recordNumber,
  amountCentavos,
  gcashReference,
  onClose,
  onSent,
}: Props) {
  const [emailConfigured, setEmailConfigured] = useState(false)
  const [sendEmail, setSendEmail] = useState(false)
  const [note, setNote] = useState('')
  const [proofFile, setProofFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState('')
  const [history, setHistory] = useState<ReceiptDelivery[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestKey = useRef(makeRequestKey())

  useEffect(() => {
    let active = true
    void receiptDeliveryApi
      .capabilities()
      .then(cap => {
        if (active) setEmailConfigured(Boolean(cap.emailConfigured))
      })
      .catch(() => undefined)
    void receiptDeliveryApi
      .listForReceipt(receiptKind, receiptId)
      .then(items => {
        if (active) setHistory(items)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [receiptKind, receiptId])

  function handleFileChange(file: File | null) {
    setFileError('')
    if (!file) {
      setProofFile(null)
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setFileError('Choose a PNG or JPEG confirmation image.')
      setProofFile(null)
      return
    }
    if (file.size > MAX_PROOF_BYTES) {
      setFileError('The confirmation image must not exceed 3 MB.')
      setProofFile(null)
      return
    }
    setProofFile(file)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || fileError) return
    setBusy(true)
    setError('')
    try {
      const created = await receiptDeliveryApi.send({
        receiptKind,
        receiptId,
        deliveryChannel: sendEmail && emailConfigured ? 'Both' : 'InApp',
        note: note.trim() || undefined,
        requestKey: requestKey.current,
        proof: proofFile,
      })
      await onSent?.(created)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The proof receipt could not be sent.')
    } finally {
      setBusy(false)
    }
  }

  const alreadySent = history.length > 0

  return (
    <LumoDialog
      eyebrow={`Official record ${recordNumber}`}
      title={alreadySent ? 'Resend proof receipt to user' : 'Send proof receipt to user'}
      description="Delivers an official proof notification with PDF receipt access directly to the borrower."
      busy={busy}
      onClose={() => !busy && onClose()}
    >
      <dl className="mb-4 grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Recipient</dt>
          <dd className="font-semibold text-[var(--sl-text-header)]">{recipientName}</dd>
          {recipientSchoolId ? <dd className="font-mono text-xs text-[var(--sl-text-muted)]">{recipientSchoolId}</dd> : null}
        </div>
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Amount</dt>
          <dd className="font-bold tabular-nums text-[var(--sl-text-header)]">{paymentMoney(amountCentavos)}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--sl-text-secondary)]">Reference</dt>
          <dd className="font-mono text-xs font-semibold tabular-nums text-[var(--sl-text-header)]">
            {gcashReference ? formatGcashReference(gcashReference) : recordNumber}
          </dd>
        </div>
      </dl>

      {alreadySent ? (
        <NoticeBanner tone="info" title={`Previously sent ${history.length} time${history.length === 1 ? '' : 's'}`}>
          <p>Last sent {fineDate(history[0].sentAt)} by {history[0].sentByName || 'Library personnel'}.</p>
        </NoticeBanner>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}

        <div className="space-y-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--sl-text-secondary)]">Delivery channels</p>
          <label className="flex items-center gap-2.5">
            <input type="checkbox" checked readOnly disabled className="h-4 w-4 accent-[#0b5ea2]" />
            <span className="font-medium text-[var(--sl-text-header)]">In-app proof inbox &amp; Important notification (always included)</span>
          </label>
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={sendEmail && emailConfigured}
              disabled={busy || !emailConfigured}
              onChange={e => setSendEmail(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#0b5ea2]"
            />
            <span className="text-[var(--sl-text)]">
              <span className="inline-flex items-center gap-1 font-medium">
                <Mail size={14} aria-hidden="true" />
                Also send to school email with PDF
              </span>
              {!emailConfigured ? (
                <span className="mt-0.5 block text-xs text-[var(--sl-text-muted)]">
                  School email delivery is not configured on this server. In-app delivery still sends immediately.
                </span>
              ) : null}
            </span>
          </label>
        </div>

        <FormField
          id="receipt-delivery-note"
          label="Message to borrower"
          helperText="Optional plain-language note (up to 500 characters)."
        >
          <textarea
            id="receipt-delivery-note"
            rows={2}
            maxLength={500}
            value={note}
            disabled={busy}
            onChange={e => setNote(e.target.value)}
            placeholder="e.g., Your GCash payment has been verified and recorded."
            className="sl-input h-20 py-2"
          />
        </FormField>

        <FormField
          id="receipt-delivery-proof"
          label="Staff confirmation screenshot (optional)"
          error={fileError || undefined}
          helperText="Attach an optional PNG or JPEG screenshot from the library GCash phone (max 3 MB)."
        >
          <label
            htmlFor="receipt-delivery-proof"
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-dashed border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] px-4 py-2 text-sm font-semibold text-[#0b5ea2] hover:bg-[var(--sl-bg-hover)] sm:min-h-[40px]"
          >
            <Upload size={16} aria-hidden="true" />
            {proofFile ? 'Choose another image' : 'Attach confirmation screenshot'}
          </label>
          <input
            id="receipt-delivery-proof"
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
          removeLabel="Remove confirmation screenshot"
          onRemove={() => {
            setProofFile(null)
            setFileError('')
          }}
        />

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || Boolean(fileError)}>
            <Send size={15} aria-hidden="true" />
            {busy ? 'Sending…' : 'Send proof receipt'}
          </Button>
        </div>
      </form>
    </LumoDialog>
  )
}
