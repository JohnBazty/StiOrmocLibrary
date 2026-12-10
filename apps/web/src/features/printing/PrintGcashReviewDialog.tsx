import { useEffect, useState } from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { RequiredMark, Button, LumoDialog, NoticeBanner } from '../../components/ui'
import { notifyPaymentUpdate } from '../payments/payment-updates'
import {
  formatGcashReference,
  gcashApi,
  paymentMoney,
  receiptDeliveryApi,
  type GcashSubmission,
} from '../payments/payments-api'
import type { PrintRequest } from './printing-api'

type Props = {
  submissionId: string
  request: PrintRequest
  onClose: () => void
  onUpdated: () => Promise<unknown> | void
}

export function PrintGcashReviewDialog({ submissionId, request, onClose, onUpdated }: Props) {
  const [submission, setSubmission] = useState<GcashSubmission | null>(null)
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<'inspect' | 'reject'>('inspect')
  const [note, setNote] = useState('')
  const [sendProof, setSendProof] = useState(true)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    void gcashApi
      .listAdminQueue({ kind: 'Printing', status: 'Pending' })
      .then(result => {
        if (!active) return
        const match = result.items.find(item => item.submissionId === submissionId) ?? null
        setSubmission(match)
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load GCash submission details.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [submissionId])

  async function handleVerify() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await gcashApi.verifySubmission(submissionId, note.trim() || undefined)
      if (sendProof && updated?.receiptId) {
        const key = globalThis.crypto?.randomUUID?.() ?? `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`
        await receiptDeliveryApi
          .send({
            receiptKind: 'Printing',
            receiptId: updated.receiptId,
            deliveryChannel: 'InApp',
            note: note.trim() || undefined,
            requestKey: key,
          })
          .catch(() => undefined)
      }
      notifyPaymentUpdate()
      await onUpdated()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not verify this GCash receipt.')
    } finally {
      setBusy(false)
    }
  }

  async function handleReject() {
    if (busy) return
    const trimmed = reason.trim()
    if (trimmed.length < 10) {
      setError('Enter a clear reason of at least 10 characters so the borrower knows what to fix.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await gcashApi.rejectSubmission(submissionId, trimmed)
      notifyPaymentUpdate()
      await onUpdated()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not return this GCash receipt.')
    } finally {
      setBusy(false)
    }
  }

  const amountCentavos = submission
    ? submission.amountCentavos
    : Math.round(Number(request.balance ?? request.calculated_cost) * 100)

  return (
    <LumoDialog
      eyebrow={`Printing Request #${request.request_id} · GCash review`}
      title="Review Printing GCash receipt"
      description={`${request.full_name || 'Borrower'} (${request.school_id || ''}) · ${request.file_name}`}
      size="lg"
      busy={busy}
      onClose={() => !busy && onClose()}
      footer={
        mode === 'inspect' ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('reject')}>
              <XCircle size={15} aria-hidden="true" />
              Return for correction
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" disabled={busy} onClick={onClose}>
                Close
              </Button>
              <Button disabled={busy} onClick={() => void handleVerify()}>
                <CheckCircle2 size={15} aria-hidden="true" />
                {busy ? 'Recording…' : 'Verify & record payment'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('inspect')}>
              Back
            </Button>
            <Button variant="danger" disabled={busy || reason.trim().length < 10} onClick={() => void handleReject()}>
              <XCircle size={15} aria-hidden="true" />
              {busy ? 'Returning…' : 'Return for correction'}
            </Button>
          </div>
        )
      }
    >
      <div className="space-y-4">
        {error ? (
          <NoticeBanner tone="error" title="Could not complete review">
            <p>{error}</p>
          </NoticeBanner>
        ) : null}

        <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--sl-text-secondary)]">Amount due</dt>
            <dd className="text-base font-semibold tabular-nums text-[var(--sl-text)]">
              {paymentMoney(amountCentavos)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--sl-text-secondary)]">13-digit GCash Ref #</dt>
            <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
              {loading ? 'Loading…' : submission ? formatGcashReference(submission.gcashReference) : 'Pending lookup'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--sl-text-secondary)]">Sender mobile</dt>
            <dd className="font-mono text-[var(--sl-text)]">{submission?.senderMobile || 'Not provided'}</dd>
          </div>
        </dl>

        <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
          <img
            src={gcashApi.receiptImageUrl(submissionId, 'admin')}
            alt={`GCash receipt screenshot for print request #${request.request_id}`}
            className="max-h-96 w-auto rounded object-contain"
          />
        </div>

        {mode === 'inspect' ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="print-gcash-verification-note" className="block text-[13px] font-semibold text-[var(--sl-text)]">
                Verification note <span className="font-normal text-[var(--sl-text-secondary)]">(optional)</span>
              </label>
              <input id="print-gcash-verification-note"
                type="text"
                maxLength={500}
                placeholder="e.g., Matched in library GCash app"
                value={note}
                disabled={busy}
                onChange={e => setNote(e.target.value)}
                className="min-h-[40px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm">
              <input
                type="checkbox"
                checked={sendProof}
                disabled={busy}
                onChange={e => setSendProof(e.target.checked)}
                className="h-4 w-4 accent-[#0b5ea2]"
              />
              <span className="font-medium text-[var(--sl-text)]">Send proof receipt to user</span>
            </label>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="print-gcash-return-reason" className="block text-[13px] font-semibold text-[var(--sl-text)]">
              Reason for returning<RequiredMark />
            </label>
            <textarea id="print-gcash-return-reason" aria-required="true"
              rows={3}
              maxLength={1000}
              placeholder="Explain what needs to be fixed (at least 10 characters)."
              value={reason}
              disabled={busy}
              onChange={e => setReason(e.target.value)}
              className="w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] p-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none"
            />
            <p className="text-xs text-[var(--sl-text-secondary)]">{reason.trim().length} / 10 minimum characters</p>
          </div>
        )}
      </div>
    </LumoDialog>
  )
}
