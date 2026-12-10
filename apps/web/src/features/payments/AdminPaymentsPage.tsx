import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Download, Eye, RotateCcw, Search, Send, XCircle } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import {
  RequiredMark, Button,
  LumoDialog,
  NoticeBanner,
  PageHeader,
  SectionCard,
  StatusBadge,
  cn,
} from '../../components/ui'
import { getCurrentIdentity } from '../auth/auth-storage'
import { fineDate } from '../fines/fine-format'
import { finesApi } from '../fines/fines-api'
import { printingApi, printingRefundsApi, type PrintingRefund } from '../printing/printing-api'
import { CompletePrintRefundDialog } from '../printing/CompletePrintRefundDialog'
import { notifyPaymentUpdate, usePaymentUpdates } from './payment-updates'
import {
  formatGcashReference,
  gcashApi,
  paymentMoney,
  paymentRequest,
  receiptDeliveryApi,
  type GcashSubmission,
  type PaymentKind,
  type ReceiptDeliveryKind,
} from './payments-api'

function deliveryKindOf(kind: PaymentKind): ReceiptDeliveryKind {
  if (kind === 'Printing') return 'Printing'
  if (kind === 'Other') return 'ServiceCharge'
  return 'Fine'
}

function kindLabel(kind: PaymentKind): string {
  if (kind === 'Printing') return 'Printing'
  if (kind === 'LostBook') return 'Lost book'
  if (kind === 'Other') return 'Service charge'
  return 'Fine'
}

function statusBadgeMeta(status: string): { label: string; tone: 'success' | 'warning' | 'error' | 'neutral' } {
  if (status === 'Verified') return { label: 'Verified', tone: 'success' }
  if (status === 'Rejected') return { label: 'Returned', tone: 'error' }
  if (status === 'Cancelled') return { label: 'Cancelled', tone: 'neutral' }
  return { label: 'Pending review', tone: 'warning' }
}

export function AdminPaymentsPage() {
  const identity = getCurrentIdentity()
  const isLibrarian = identity?.role === 'Librarian'
  const isStaff = identity?.role === 'Staff'

  const [statusFilter, setStatusFilter] = useState<string>('Pending')
  const [kindFilter, setKindFilter] = useState<string>(isStaff ? 'Printing' : '')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const [rows, setRows] = useState<GcashSubmission[]>([])
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(25)
  const [loading, setLoading] = useState(true)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [reviewing, setReviewing] = useState<GcashSubmission | null>(null)
  const [refundsByRequestId, setRefundsByRequestId] = useState<Record<number, PrintingRefund>>({})
  const [payingRefund, setPayingRefund] = useState<PrintingRefund | null>(null)
  const [autoSendProof, setAutoSendProof] = useState(true)
  const [reviewMode, setReviewMode] = useState<'inspect' | 'reject' | 'reverse'>('inspect')
  const [verifyNote, setVerifyNote] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [reverseReason, setReverseReason] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const requestSeq = useRef(0)

  const load = useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++requestSeq.current
    const silent = options?.silent ?? false
    if (!silent) {
      setLoading(true)
      setError('')
    }
    try {
      const [result, refundsResult] = await Promise.all([
        gcashApi.listAdminQueue({
          status: statusFilter || undefined,
          kind: isStaff ? 'Printing' : kindFilter || undefined,
          search: search.trim() || undefined,
          page,
        }),
        isStaff
          ? Promise.resolve({ items: [] as PrintingRefund[] })
          : printingRefundsApi.adminList({ status: 'all' }).catch(() => ({ items: [] as PrintingRefund[] })),
      ])
      if (seq !== requestSeq.current) return
      setRows(result.items)
      setTotal(result.pagination.total)
      setLimit(result.pagination.limit)
      const activeRefunds: Record<number, PrintingRefund> = {}
      for (const refund of refundsResult.items) {
        if (refund.refundStatus === 'Requested' || refund.refundStatus === 'Approved') {
          activeRefunds[refund.requestId] = refund
        }
      }
      setRefundsByRequestId(activeRefunds)
      setError('')
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setError(cause instanceof Error ? cause.message : 'GCash payment queue could not load.')
    } finally {
      if (seq === requestSeq.current) {
        setHasLoaded(true)
        setLoading(false)
      }
    }
  }, [statusFilter, kindFilter, search, page, isStaff])

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 250 : 0)
    return () => clearTimeout(timer)
  }, [load, search])

  usePaymentUpdates(() => (submitting ? undefined : load({ silent: true })), 15000)

  function openReview(item: GcashSubmission, initialMode: 'inspect' | 'reverse' = 'inspect') {
    setReviewing(item)
    setReviewMode(initialMode)
    setAutoSendProof(true)
    setVerifyNote('')
    setRejectReason('')
    setReverseReason('')
    setDialogError('')
  }

  async function handleReverse() {
    if (!reviewing || !reviewing.receiptId || submitting) return
    const trimmed = reverseReason.trim()
    if (trimmed.length < 10) {
      setDialogError('Enter a clear audit reason of at least 10 characters.')
      return
    }
    setSubmitting(true)
    setDialogError('')
    try {
      if (reviewing.kind === 'Printing') {
        await printingApi.reverseReceipt(reviewing.receiptId, trimmed)
      } else if (reviewing.kind === 'Other') {
        await paymentRequest(`admin/service-charges/receipts/${reviewing.receiptId}/reverse`, { reason: trimmed })
      } else {
        await finesApi.reverse(reviewing.receiptId, trimmed)
      }
      notifyPaymentUpdate()
      setReviewing(null)
      setNotice(`Reversed payment record ${reviewing.receiptNumber ?? ''} and reopened the bill balance.`)
      await load()
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : 'Could not reverse this payment record.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVerify() {
    if (!reviewing || submitting) return
    setSubmitting(true)
    setDialogError('')
    try {
      const updated = await gcashApi.verifySubmission(reviewing.submissionId, verifyNote.trim() || undefined)
      let delivered = false
      if (autoSendProof && updated.receiptId) {
        const key = globalThis.crypto?.randomUUID?.() ?? `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`
        await receiptDeliveryApi
          .send({
            receiptKind: deliveryKindOf(updated.kind),
            receiptId: updated.receiptId,
            deliveryChannel: 'InApp',
            note: verifyNote.trim() || undefined,
            requestKey: key,
          })
          .then(() => {
            delivered = true
          })
          .catch(() => undefined)
      }
      notifyPaymentUpdate()
      setReviewing(null)
      setNotice(
        `Verified GCash Ref. ${formatGcashReference(updated.gcashReference)} and issued payment record ${updated.receiptNumber ?? ''}.${delivered ? ' Proof receipt sent to user.' : ''}`,
      )
      await load()
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : 'Could not verify this GCash submission.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReject() {
    if (!reviewing || submitting) return
    const trimmed = rejectReason.trim()
    if (trimmed.length < 10) {
      setDialogError('Enter a clear reason of at least 10 characters so the borrower knows what to fix.')
      return
    }
    setSubmitting(true)
    setDialogError('')
    try {
      const updated = await gcashApi.rejectSubmission(reviewing.submissionId, trimmed)
      notifyPaymentUpdate()
      setReviewing(null)
      setNotice(`Returned GCash Ref. ${formatGcashReference(updated.gcashReference)} for correction.`)
      await load()
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : 'Could not return this GCash submission.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDownload(item: GcashSubmission) {
    try {
      await gcashApi.downloadReceipt(item, true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download payment record.')
    }
  }

  const pages = Math.max(1, Math.ceil(total / limit))
  const hasFilters = Boolean(statusFilter || (!isStaff && kindFilter) || search.trim())

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Payment verification"
        title="Payments record"
        description={
          isStaff
            ? 'Review student and faculty Printing GCash screenshots and issue official payment records.'
            : 'Verify submitted GCash receipts across Printing, Fines, and Lost Books.'
        }
        action={<RefreshButton onRefresh={() => load()} variant="secondary" disabled={loading || submitting} />}
      />

      {notice ? (
        <NoticeBanner tone="success" title="Payment updated">
          <p>{notice}</p>
        </NoticeBanner>
      ) : null}

          {error ? (
            <NoticeBanner tone="error" title="Could not load GCash queue">
              <p>{error}</p>
            </NoticeBanner>
          ) : null}

          <SectionCard className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sl-border)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Status filter" className="flex flex-wrap gap-1">
                  {(
                    [
                      ['Pending', 'Pending review'],
                      ['Verified', 'Verified'],
                      ['Rejected', 'Returned'],
                      ['', 'All'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val || 'all'}
                      type="button"
                      aria-pressed={statusFilter === val}
                      onClick={() => {
                        setStatusFilter(val)
                        setPage(1)
                      }}
                      className={cn(
                        'min-h-[36px] rounded-[6px] px-3 py-1.5 text-xs font-semibold transition',
                        statusFilter === val
                          ? 'bg-[#0b5ea2] text-white'
                          : 'border border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)]',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {!isStaff ? (
                  <select
                    aria-label="Filter by charge type"
                    value={kindFilter}
                    onChange={event => {
                      setKindFilter(event.target.value)
                      setPage(1)
                    }}
                    className="min-h-[36px] rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-2.5 text-xs font-medium text-[var(--sl-text)]"
                  >
                    <option value="">All services</option>
                    <option value="Printing">Printing</option>
                    <option value="Fine">Fines</option>
                    <option value="LostBook">Lost books</option>
                  </select>
                ) : null}
              </div>

              <label className="relative flex min-w-[220px] flex-1 items-center sm:max-w-xs">
                <Search size={16} className="pointer-events-none absolute left-3 text-[var(--sl-text-secondary)]" aria-hidden="true" />
                <span className="sr-only">Search GCash reference, borrower, or Student ID</span>
                <input
                  type="search"
                  placeholder="Search ref #, name, or Student ID"
                  value={search}
                  maxLength={120}
                  onChange={event => {
                    setSearch(event.target.value)
                    setPage(1)
                  }}
                  className="min-h-[38px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] py-1.5 pl-9 pr-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/25"
                />
              </label>
            </div>

            {loading && !hasLoaded ? (
              <div role="status" className="p-6 text-sm text-[var(--sl-text-secondary)]">
                Loading GCash submissions…
              </div>
            ) : rows.length === 0 ? (
              <div className="space-y-3 p-8 text-center">
                <h2 className="text-base font-semibold text-[var(--sl-text)]">
                  {hasFilters ? 'No matching GCash submissions' : 'No GCash submissions yet'}
                </h2>
                <p className="mx-auto max-w-md text-sm text-[var(--sl-text-secondary)]">
                  Submitted borrower GCash receipts appear here for staff verification.
                </p>
                {hasFilters ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatusFilter('')
                      setKindFilter(isStaff ? 'Printing' : '')
                      setSearch('')
                      setPage(1)
                    }}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <ResponsiveTable label="GCash payment submissions">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="h-[44px] border-b border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] text-xs font-semibold text-[var(--sl-text-secondary)]">
                        <th className="px-4 py-2">Submitted</th>
                        <th className="px-4 py-2">Borrower</th>
                        <th className="px-4 py-2">Service &amp; item</th>
                        <th className="px-4 py-2">GCash Ref #</th>
                        <th className="px-4 py-2 text-right">Amount</th>
                        <th className="px-4 py-2">Status</th>
                        <th className="px-4 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sl-border)]">
                      {rows.map(item => {
                        const badge = statusBadgeMeta(item.reviewStatus)
                        const activeRefund =
                          !isStaff && item.kind === 'Printing' ? refundsByRequestId[item.targetId] : undefined
                        return (
                          <tr key={item.submissionId} className="hover:bg-[var(--sl-surface-subtle)]/60">
                            <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[var(--sl-text-secondary)]">
                              {fineDate(item.createdAt)}
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-[var(--sl-text)]">{item.payerName || 'Library user'}</div>
                              <div className="font-mono text-xs text-[var(--sl-text-secondary)]">{item.schoolId}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-[var(--sl-text)]">{item.description}</div>
                              <div className="text-xs text-[var(--sl-text-secondary)]">{kindLabel(item.kind)}</div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-[var(--sl-text)]">
                              {formatGcashReference(item.gcashReference)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-[var(--sl-text)]">
                              {paymentMoney(item.amountCentavos)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <StatusBadge tone={badge.tone} status={badge.label} />
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-2">
                                {item.reviewStatus === 'Pending' ? (
                                  <Button size="sm" onClick={() => openReview(item)}>
                                    <Eye size={14} aria-hidden="true" />
                                    Review receipt
                                  </Button>
                                ) : (
                                  <Button size="sm" variant="secondary" onClick={() => openReview(item)}>
                                    <Eye size={14} aria-hidden="true" />
                                    Details
                                  </Button>
                                )}
                                {item.reviewStatus === 'Verified' && item.receiptId ? (
                                  <>
                                    {activeRefund ? (
                                      <Button size="sm" onClick={() => setPayingRefund(activeRefund)}>
                                        <Send size={14} aria-hidden="true" />
                                        Pay refund
                                      </Button>
                                    ) : null}
                                    <Button size="sm" variant="secondary" onClick={() => void handleDownload(item)}>
                                      <Download size={14} aria-hidden="true" />
                                      Record
                                    </Button>
                                    {isLibrarian ? (
                                      <Button size="sm" variant="ghost" onClick={() => openReview(item, 'reverse')}>
                                        <RotateCcw size={14} aria-hidden="true" />
                                        Reverse
                                      </Button>
                                    ) : null}
                                  </>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </ResponsiveTable>

                {pages > 1 ? (
                  <nav aria-label="GCash queue pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] px-4 py-3 text-xs">
                    <span className="tabular-nums text-[var(--sl-text-secondary)]">
                      {total} submission{total === 1 ? '' : 's'}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
                        Previous
                      </Button>
                      <span className="tabular-nums text-[var(--sl-text-secondary)]">
                        Page {page} of {pages}
                      </span>
                      <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>
                        Next
                      </Button>
                    </div>
                  </nav>
                ) : null}
              </>
            )}
          </SectionCard>

      {reviewing ? (
        <LumoDialog
          eyebrow={`${kindLabel(reviewing.kind)} · GCash verification`}
          title={
            reviewing.reviewStatus === 'Pending'
              ? 'Verify GCash payment receipt'
              : 'GCash payment submission details'
          }
          description={`${reviewing.payerName || 'Borrower'} (${reviewing.schoolId || ''}) · ${reviewing.description}`}
          size="lg"
          busy={submitting}
          onClose={() => !submitting && setReviewing(null)}
          footer={
            reviewing.reviewStatus === 'Pending' ? (
              reviewMode === 'inspect' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <Button variant="secondary" disabled={submitting} onClick={() => setReviewMode('reject')}>
                    <XCircle size={15} aria-hidden="true" />
                    Return for correction
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" disabled={submitting} onClick={() => setReviewing(null)}>
                      Close
                    </Button>
                    <Button disabled={submitting} onClick={() => void handleVerify()}>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      {submitting ? 'Recording…' : 'Verify & record payment'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 w-full">
                  <Button variant="secondary" disabled={submitting} onClick={() => setReviewMode('inspect')}>
                    Back
                  </Button>
                  <Button
                    variant="danger"
                    disabled={submitting || rejectReason.trim().length < 10}
                    onClick={() => void handleReject()}
                  >
                    <XCircle size={15} aria-hidden="true" />
                    {submitting ? 'Returning…' : 'Return for correction'}
                  </Button>
                </div>
              )
            ) : reviewMode === 'reverse' && isLibrarian && reviewing.receiptId ? (
              <div className="flex flex-wrap items-center justify-end gap-2 w-full">
                <Button variant="secondary" disabled={submitting} onClick={() => setReviewing(null)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  disabled={submitting || reverseReason.trim().length < 10}
                  onClick={() => void handleReverse()}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  {submitting ? 'Reversing…' : 'Reverse payment record'}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-2 w-full">
                {!isStaff && reviewing.reviewStatus === 'Verified' && reviewing.kind === 'Printing' && refundsByRequestId[reviewing.targetId] ? (
                  <Button
                    onClick={() => {
                      const targetRefund = refundsByRequestId[reviewing.targetId]
                      setReviewing(null)
                      setPayingRefund(targetRefund)
                    }}
                  >
                    <Send size={15} aria-hidden="true" />
                    Pay refund
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => setReviewing(null)}>
                  Close
                </Button>
              </div>
            )
          }
        >
          <div className="space-y-4">
            {dialogError ? (
              <NoticeBanner tone="error" title="Could not complete review">
                <p>{dialogError}</p>
              </NoticeBanner>
            ) : null}

            <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3.5 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Amount</dt>
                <dd className="text-base font-semibold tabular-nums text-[var(--sl-text)]">
                  {paymentMoney(reviewing.amountCentavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">13-digit GCash Ref #</dt>
                <dd className="font-mono font-semibold tabular-nums text-[var(--sl-text)]">
                  {formatGcashReference(reviewing.gcashReference)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Sender mobile</dt>
                <dd className="font-mono text-[var(--sl-text)]">{reviewing.senderMobile || 'Not provided'}</dd>
              </div>
            </dl>

            <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
              <img
                src={gcashApi.receiptImageUrl(reviewing.submissionId, 'admin')}
                alt={`GCash receipt screenshot for ${reviewing.gcashReference}`}
                className="max-h-96 w-auto rounded object-contain"
              />
            </div>

            {reviewing.reviewStatus === 'Pending' && reviewMode === 'inspect' ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-semibold text-[var(--sl-text)]">
                    Verification note <span className="font-normal text-[var(--sl-text-secondary)]">(optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    placeholder="e.g., Matched in library GCash app"
                    value={verifyNote}
                    disabled={submitting}
                    onChange={e => setVerifyNote(e.target.value)}
                    className="min-h-[40px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-2 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={autoSendProof}
                    disabled={submitting}
                    onChange={e => setAutoSendProof(e.target.checked)}
                    className="h-4 w-4 accent-[#0b5ea2]"
                  />
                  <span className="font-medium text-[var(--sl-text)]">Send proof receipt to user right after verification</span>
                </label>
              </div>
            ) : null}

            {reviewing.reviewStatus === 'Pending' && reviewMode === 'reject' ? (
              <div className="space-y-1.5">
                <label htmlFor="payment-return-reason" className="block text-[13px] font-semibold text-[var(--sl-text)]">
                  Reason for returning<RequiredMark />
                </label>
                <textarea
                  id="payment-return-reason"
                  aria-required="true"
                  rows={3}
                  maxLength={1000}
                  placeholder="Explain what needs to be fixed (at least 10 characters, e.g., screenshot is cropped or reference number does not match)."
                  value={rejectReason}
                  disabled={submitting}
                  onChange={e => setRejectReason(e.target.value)}
                  className="w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] p-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none"
                />
                <p className="text-xs text-[var(--sl-text-secondary)]">
                  {rejectReason.trim().length} / 10 minimum characters
                </p>
              </div>
            ) : null}

            {reviewMode === 'reverse' && isLibrarian && reviewing.receiptId ? (
              <div className="space-y-1.5">
                <NoticeBanner tone="warning" title="Reversing this payment record">
                  <p>
                    Marks record <strong className="font-mono">{reviewing.receiptNumber}</strong> as Reversed without deleting it, reopens the unpaid balance, refreshes clearance, and notifies the borrower.
                  </p>
                </NoticeBanner>
                <label htmlFor="payment-reversal-reason" className="block pt-2 text-[13px] font-semibold text-[var(--sl-text)]">
                  Reversal audit reason<RequiredMark />
                </label>
                <textarea
                  id="payment-reversal-reason"
                  aria-required="true"
                  rows={3}
                  maxLength={1000}
                  placeholder="Explain why this payment record is being reversed (at least 10 characters)."
                  value={reverseReason}
                  disabled={submitting}
                  onChange={e => setReverseReason(e.target.value)}
                  className="w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] p-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none"
                />
                <p className="text-xs text-[var(--sl-text-secondary)]">
                  {reverseReason.trim().length} / 10 minimum characters
                </p>
              </div>
            ) : null}

            {!isStaff && reviewing.reviewStatus === 'Verified' && reviewing.kind === 'Printing' && refundsByRequestId[reviewing.targetId] ? (
              <NoticeBanner tone="info" title="Refund requested by borrower">
                <p>
                  {refundsByRequestId[reviewing.targetId].refundMethod} refund of{' '}
                  <strong>₱{Number(refundsByRequestId[reviewing.targetId].refundAmountPhp).toFixed(2)}</strong> —{' '}
                  {refundsByRequestId[reviewing.targetId].reason}
                </p>
              </NoticeBanner>
            ) : null}

            {reviewing.reviewStatus !== 'Pending' && reviewing.reviewNote ? (
              <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm">
                <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Review note</p>
                <p className="mt-1 text-[var(--sl-text)]">{reviewing.reviewNote}</p>
              </div>
            ) : null}
          </div>
        </LumoDialog>
      ) : null}

      {payingRefund ? (
        <CompletePrintRefundDialog
          refund={payingRefund}
          onClose={() => setPayingRefund(null)}
          onCompleted={async () => {
            setNotice(`Refund for print request #${payingRefund.requestId} completed and receipt sent to borrower.`)
            await load()
          }}
        />
      ) : null}
    </div>
  )
}
