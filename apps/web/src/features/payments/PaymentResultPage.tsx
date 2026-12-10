import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Download, Eye, RotateCcw, XCircle } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { Button, LumoDialog, NoticeBanner, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { getCurrentIdentity } from '../auth/auth-storage'
import { fineDate } from '../fines/fine-format'
import { notifyPaymentUpdate } from './payment-updates'
import {
  formatGcashReference,
  gcashApi,
  paymentMoney,
  receiptDeliveryApi,
  type GcashSubmission,
  type PaymentKind,
  type ReceiptDelivery,
} from './payments-api'

function kindLabel(kind: PaymentKind): string {
  if (kind === 'Printing') return 'Printing'
  if (kind === 'LostBook') return 'Lost-book replacement'
  if (kind === 'Other') return 'Library service'
  return 'Library fine'
}

function statusHeading(status: string): string {
  if (status === 'Verified') return 'Verified & recorded'
  if (status === 'Rejected') return 'Returned for correction'
  if (status === 'Cancelled') return 'GCash submission cancelled'
  return 'Awaiting staff verification'
}

function statusTone(status: string): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'Verified') return 'success'
  if (status === 'Rejected') return 'error'
  if (status === 'Cancelled') return 'neutral'
  return 'warning'
}

export function PaymentResultPage() {
  const [params] = useSearchParams()
  const submissionId = params.get('submission') ?? params.get('payment') ?? ''
  const prefix = getCurrentIdentity()?.role === 'Faculty' ? '/faculty' : '/student'

  const [submission, setSubmission] = useState<GcashSubmission | null>(null)
  const [proofDelivery, setProofDelivery] = useState<ReceiptDelivery | null>(null)
  const [showProofModal, setShowProofModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(submissionId)) {
      setSubmission(null)
      setError('Choose a GCash payment from your Payment records, Printing, or Fines page.')
      setLoading(false)
      return
    }
    try {
      const data = await gcashApi.readSubmission(submissionId)
      setSubmission(data)
      if (data.reviewStatus === 'Verified') {
        notifyPaymentUpdate()
        if (data.receiptId) {
          const targetKind = data.kind === 'Printing' ? 'Printing' : data.kind === 'Other' ? 'ServiceCharge' : 'Fine'
          void receiptDeliveryApi
            .listForBorrower()
            .then(items => {
              const found = items.find(item => item.receiptKind === targetKind && Number(item.receiptId) === data.receiptId) ?? null
              setProofDelivery(found)
            })
            .catch(() => undefined)
        }
      }
    } catch (cause) {
      setSubmission(null)
      setError(cause instanceof Error ? cause.message : 'This GCash payment record could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [submissionId])

  useEffect(() => {
    void load()
  }, [load])

  async function handleCancel() {
    if (!submission || busy) return
    setBusy(true)
    setActionError('')
    try {
      const updated = await gcashApi.cancelSubmission(submission.submissionId)
      setSubmission(updated)
      notifyPaymentUpdate()
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'This submission could not be cancelled.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDownload() {
    if (!submission || !submission.receiptId || busy) return
    setBusy(true)
    setActionError('')
    try {
      await gcashApi.downloadReceipt(submission)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'The payment record could not be downloaded.')
    } finally {
      setBusy(false)
    }
  }

  const backToService = submission?.kind === 'Printing' ? `${prefix}/printing` : `${prefix}/fines`
  const resubmitPath = submission
    ? `/payments/gcash?kind=${encodeURIComponent(submission.kind)}&targetId=${submission.targetId}`
    : `${prefix}/transactions`

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
      <div>
        <Link
          to={`${prefix}/transactions`}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#0b5ea2] hover:underline sm:min-h-0"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Payment records
        </Link>
      </div>

      <PageHeader
        eyebrow="GCash payment status"
        title={submission ? statusHeading(submission.reviewStatus) : error ? 'Payment unavailable' : 'Checking GCash submission'}
        description={
          submission
            ? `${kindLabel(submission.kind)} · ${submission.description}`
            : 'Review the verification status of your GCash payment record.'
        }
        action={
          <RefreshButton label="Refresh status" onRefresh={load} variant="secondary" disabled={loading || busy} />
        }
      />

      {loading ? (
        <SectionCard className="p-6">
          <p role="status" className="text-sm text-[var(--sl-text-secondary)]">
            Loading your GCash payment status…
          </p>
        </SectionCard>
      ) : error ? (
        <NoticeBanner tone="error" title="Could not load payment status">
          <p>{error}</p>
        </NoticeBanner>
      ) : submission ? (
        <SectionCard className="space-y-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sl-border)] pb-4">
            <div className="flex items-center gap-2.5">
              {submission.reviewStatus === 'Verified' ? (
                <CheckCircle2 size={22} className="text-[#166534] dark:text-[#86efac]" aria-hidden="true" />
              ) : submission.reviewStatus === 'Rejected' ? (
                <XCircle size={22} className="text-[#b42318] dark:text-[#fca5a5]" aria-hidden="true" />
              ) : (
                <Clock size={22} className="text-[#b45309] dark:text-[#fcd34d]" aria-hidden="true" />
              )}
              <StatusBadge tone={statusTone(submission.reviewStatus)} status={statusHeading(submission.reviewStatus)} />
            </div>
            <p className="text-xl font-semibold tabular-nums text-[var(--sl-text)]">
              {paymentMoney(submission.amountCentavos)}
            </p>
          </div>

          {submission.reviewStatus === 'Pending' ? (
            <NoticeBanner tone="info" title="Waiting for library staff review">
              <p>
                Library staff will verify your GCash reference number and screenshot. You will receive an in-app notification once your official payment record is issued.
              </p>
            </NoticeBanner>
          ) : null}

          {submission.reviewStatus === 'Verified' ? (
            <NoticeBanner tone="success" title="Payment verified and recorded">
              <p>
                Official payment record{' '}
                <strong className="font-mono">{submission.receiptNumber || 'issued'}</strong> has been recorded for this charge with ₱0.00 transaction fee.
              </p>
            </NoticeBanner>
          ) : null}

          {submission.reviewStatus === 'Rejected' ? (
            <NoticeBanner tone="error" title="Returned for correction">
              <p>{submission.reviewNote || 'Your submission could not be verified. Check your reference number and upload a clearer receipt.'}</p>
            </NoticeBanner>
          ) : null}

          {actionError ? (
            <NoticeBanner tone="error" title="Action failed">
              <p>{actionError}</p>
            </NoticeBanner>
          ) : null}

          <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Service</dt>
              <dd className="font-semibold text-[var(--sl-text)]">{kindLabel(submission.kind)}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Payment method</dt>
              <dd className="font-semibold text-[var(--sl-text)]">GCash (₱0.00 fee)</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">GCash reference</dt>
              <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
                {formatGcashReference(submission.gcashReference)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--sl-text-secondary)]">Submitted</dt>
              <dd className="tabular-nums text-[var(--sl-text)]">{fineDate(submission.createdAt)}</dd>
            </div>
            {submission.receiptNumber ? (
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Official record #</dt>
                <dd className="font-mono font-semibold text-[var(--sl-text)]">{submission.receiptNumber}</dd>
              </div>
            ) : null}
            {submission.reviewedAt ? (
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Reviewed</dt>
                <dd className="tabular-nums text-[var(--sl-text)]">{fineDate(submission.reviewedAt)}</dd>
              </div>
            ) : null}
          </dl>

          <details className="rounded-[8px] border border-[var(--sl-border)] p-3">
            <summary className="cursor-pointer text-sm font-semibold text-[#0b5ea2]">
              View submitted GCash receipt screenshot
            </summary>
            <div className="mt-3 flex justify-center rounded-[6px] bg-[var(--sl-surface-subtle)] p-3">
              <img
                src={gcashApi.receiptImageUrl(submission.submissionId, 'user')}
                alt="Submitted GCash receipt screenshot"
                className="max-h-96 w-auto rounded object-contain"
              />
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] pt-4">
            <Link
              to={backToService}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border)] px-4 py-2 text-sm font-semibold text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)] sm:min-h-[40px]"
            >
              Back to {submission.kind === 'Printing' ? 'Printing' : 'Fines'}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>

            <div className="flex flex-wrap gap-2">
              {submission.reviewStatus === 'Pending' ? (
                <Button variant="secondary" disabled={busy} onClick={() => void handleCancel()}>
                  Cancel submission
                </Button>
              ) : null}

              {submission.reviewStatus === 'Rejected' || submission.reviewStatus === 'Cancelled' ? (
                <Link
                  to={resubmitPath}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87] sm:min-h-[40px]"
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  Submit corrected GCash record
                </Link>
              ) : null}

              {submission.reviewStatus === 'Verified' && proofDelivery ? (
                <Button variant="secondary" disabled={busy} onClick={() => setShowProofModal(true)}>
                  <Eye size={16} aria-hidden="true" />
                  View proof receipt
                </Button>
              ) : null}

              {submission.reviewStatus === 'Verified' && submission.receiptId ? (
                <Button disabled={busy} onClick={() => void handleDownload()}>
                  <Download size={16} aria-hidden="true" />
                  {busy ? 'Downloading…' : 'Download payment record'}
                </Button>
              ) : null}
            </div>
          </div>
        </SectionCard>
      ) : null}

      {showProofModal && submission && proofDelivery ? (
        <LumoDialog
          eyebrow={`Official record ${proofDelivery.recordNumber || submission.receiptNumber || ''}`}
          title="Proof receipt from the library"
          description={submission.description}
          onClose={() => setShowProofModal(false)}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowProofModal(false)}>
                Close
              </Button>
              {submission.receiptId ? (
                <Button disabled={busy} onClick={() => void handleDownload()}>
                  <Download size={15} aria-hidden="true" />
                  Download PDF
                </Button>
              ) : null}
            </div>
          }
        >
          <div className="space-y-4">
            <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Amount</dt>
                <dd className="font-bold tabular-nums text-[var(--sl-text)]">{paymentMoney(submission.amountCentavos)}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Sent</dt>
                <dd className="tabular-nums text-[var(--sl-text)]">{fineDate(proofDelivery.sentAt)}</dd>
              </div>
            </dl>
            {proofDelivery.messageNote ? (
              <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm">
                <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Message from library personnel</p>
                <p className="mt-1 text-[var(--sl-text)]">{proofDelivery.messageNote}</p>
              </div>
            ) : null}
            {proofDelivery.hasStaffProofImage ? (
              <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
                <img
                  src={receiptDeliveryApi.proofImageUrl(proofDelivery.deliveryId, 'user')}
                  alt="Staff payment confirmation screenshot"
                  className="max-h-96 w-auto rounded object-contain"
                />
              </div>
            ) : null}
          </div>
        </LumoDialog>
      ) : null}
    </main>
  )
}
