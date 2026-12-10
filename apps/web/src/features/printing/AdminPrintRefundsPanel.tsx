import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Download, Eye, Search, XCircle } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { Button, FormField, LumoDialog, NoticeBanner, SectionCard, StatusBadge } from '../../components/ui'
import { fineDate } from '../fines/fine-format'
import { CompletePrintRefundDialog } from './CompletePrintRefundDialog'
import { printingRefundsApi, type PrintingRefund } from './printing-api'

export function AdminPrintRefundsPanel() {
  const [status, setStatus] = useState('all')
  const [method, setMethod] = useState('all')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<PrintingRefund[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [completing, setCompleting] = useState<PrintingRefund | null>(null)
  const [rejecting, setRejecting] = useState<PrintingRefund | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [proofRefund, setProofRefund] = useState<PrintingRefund | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await printingRefundsApi.adminList({
        status,
        method,
        search: search.trim() || undefined,
      })
      setRows(result.items)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load printing refunds.')
    } finally {
      setLoading(false)
    }
  }, [status, method, search])

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 250 : 0)
    return () => clearTimeout(timer)
  }, [load, search])

  async function handleApprove(row: PrintingRefund) {
    setBusy(`approve-${row.refundId}`)
    setError('')
    setNotice('')
    try {
      await printingRefundsApi.adminApprove(row.refundId)
      setNotice(`Refund for print request #${row.requestId} approved. Complete payout when ready.`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to approve refund.')
    } finally {
      setBusy('')
    }
  }

  async function handleReject() {
    if (!rejecting || rejectReason.trim().length < 10) return
    setBusy(`reject-${rejecting.refundId}`)
    setError('')
    setNotice('')
    try {
      await printingRefundsApi.adminReject(rejecting.refundId, rejectReason.trim())
      setNotice(`Refund for print request #${rejecting.requestId} declined. Print hold released.`)
      setRejecting(null)
      setRejectReason('')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to decline refund.')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="space-y-4">
      {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}
      {notice ? <NoticeBanner tone="success">{notice}</NoticeBanner> : null}

      <SectionCard className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter refund status"
              value={status}
              onChange={e => setStatus(e.target.value)}
              className="sl-input w-auto"
            >
              <option value="all">All statuses</option>
              <option value="Requested">Requested</option>
              <option value="Approved">Approved</option>
              <option value="Completed">Completed</option>
              <option value="Rejected">Rejected</option>
              <option value="Cancelled">Cancelled</option>
            </select>
            <select
              aria-label="Filter refund method"
              value={method}
              onChange={e => setMethod(e.target.value)}
              className="sl-input w-auto"
            >
              <option value="all">All methods</option>
              <option value="Cash">Cash</option>
              <option value="GCash">GCash</option>
            </select>
            <label className="relative flex min-w-[220px] items-center">
              <Search size={15} className="pointer-events-none absolute left-3 text-[var(--sl-text-muted)]" aria-hidden="true" />
              <span className="sr-only">Search printing refunds</span>
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Borrower, file, or RF #"
                className="sl-input pl-9"
              />
            </label>
          </div>
          <RefreshButton onRefresh={load} variant="secondary" disabled={loading || busy !== ''} />
        </div>
      </SectionCard>

      <SectionCard className="overflow-hidden">
        <ResponsiveTable label="Printing refunds">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="h-[44px] border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] text-xs font-semibold text-[var(--sl-text-secondary)]">
                <th className="px-4 py-2">Requested</th>
                <th className="px-4 py-2">Borrower</th>
                <th className="px-4 py-2">Print job</th>
                <th className="px-4 py-2">Method</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sl-border)]">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[var(--sl-text-secondary)]">
                    Loading printing refunds…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[var(--sl-text-secondary)]">
                    No printing refund requests match these filters.
                  </td>
                </tr>
              ) : (
                rows.map(row => (
                  <tr key={row.refundId} className="align-top hover:bg-[var(--sl-bg-subtle)]/60">
                    <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-[var(--sl-text-secondary)]">
                      {fineDate(row.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[var(--sl-text-header)]">{row.studentName || 'Borrower'}</p>
                      <p className="font-mono text-xs text-[var(--sl-text-muted)]">{row.schoolId}</p>
                    </td>
                    <td className="max-w-[260px] px-4 py-3">
                      <p className="truncate font-semibold text-[var(--sl-text-header)]">
                        #{row.requestId} · {row.fileName}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[var(--sl-text-secondary)]">{row.reason}</p>
                      {row.refundNumber ? (
                        <p className="mt-1 font-mono text-xs font-semibold text-[#0b5ea2]">{row.refundNumber}</p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <p className="font-medium text-[var(--sl-text-header)]">{row.refundMethod}</p>
                      {row.recipientGcashMobileMasked ? (
                        <p className="font-mono text-xs text-[var(--sl-text-muted)]">{row.recipientGcashMobileMasked}</p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-[var(--sl-text-header)]">
                      ₱{Number(row.refundAmountPhp).toFixed(2)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <StatusBadge status={row.refundStatus} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {row.refundStatus === 'Requested' ? (
                          <>
                            <Button
                              size="sm"
                              disabled={busy !== ''}
                              onClick={() => void handleApprove(row)}
                            >
                              <CheckCircle2 size={14} aria-hidden="true" />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy !== ''}
                              onClick={() => {
                                setRejecting(row)
                                setRejectReason('')
                              }}
                            >
                              <XCircle size={14} aria-hidden="true" />
                              Decline
                            </Button>
                          </>
                        ) : null}

                        {row.refundStatus === 'Approved' ? (
                          <>
                            <Button size="sm" disabled={busy !== ''} onClick={() => setCompleting(row)}>
                              <CheckCircle2 size={14} aria-hidden="true" />
                              Complete refund
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy !== ''}
                              onClick={() => {
                                setRejecting(row)
                                setRejectReason('')
                              }}
                            >
                              Decline
                            </Button>
                          </>
                        ) : null}

                        {row.refundStatus === 'Completed' ? (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                void printingRefundsApi
                                  .downloadPdf(row.refundId, row.refundNumber ?? 'printing-refund', true)
                                  .catch(cause => setError(cause instanceof Error ? cause.message : 'PDF download failed.'))
                              }
                            >
                              <Download size={14} aria-hidden="true" />
                              PDF
                            </Button>
                            {row.hasProofImage ? (
                              <Button size="sm" variant="ghost" onClick={() => setProofRefund(row)}>
                                <Eye size={14} aria-hidden="true" />
                                Proof
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ResponsiveTable>
      </SectionCard>

      {completing ? (
        <CompletePrintRefundDialog
          refund={completing}
          onClose={() => setCompleting(null)}
          onCompleted={() => {
            setNotice(`Refund for print request #${completing.requestId} completed.`)
            return load()
          }}
        />
      ) : null}

      {rejecting ? (
        <LumoDialog
          title="Decline this refund request?"
          role="alertdialog"
          description="Declining releases the print hold and notifies the borrower with your reason."
          busy={busy !== ''}
          onClose={() => !busy && setRejecting(null)}
          footer={
            <>
              <Button variant="secondary" disabled={busy !== ''} onClick={() => setRejecting(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={busy !== '' || rejectReason.trim().length < 10}
                onClick={() => void handleReject()}
              >
                {busy ? 'Declining…' : 'Decline refund'}
              </Button>
            </>
          }
        >
          <FormField
            id="reject-refund-reason"
            label="Reason for declining"
            required
            error={
              rejectReason.length > 0 && rejectReason.trim().length < 10
                ? `Enter at least 10 characters (${10 - rejectReason.trim().length} more needed).`
                : undefined
            }
          >
            <textarea aria-required="true"
              id="reject-refund-reason"
              rows={3}
              maxLength={1000}
              value={rejectReason}
              disabled={busy !== ''}
              onChange={e => setRejectReason(e.target.value)}
              placeholder="Explain why this refund request cannot be approved"
              className="sl-input h-24 py-2"
            />
          </FormField>
        </LumoDialog>
      ) : null}

      {proofRefund ? (
        <LumoDialog
          title={`Refund proof · ${proofRefund.refundNumber ?? ''}`}
          onClose={() => setProofRefund(null)}
          footer={
            <Button variant="secondary" onClick={() => setProofRefund(null)}>
              Close
            </Button>
          }
        >
          <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3">
            <img
              src={printingRefundsApi.proofImageUrl(proofRefund.refundId, true)}
              alt={`GCash refund screenshot for ${proofRefund.refundNumber ?? proofRefund.refundId}`}
              className="max-h-96 w-auto rounded object-contain"
            />
          </div>
        </LumoDialog>
      ) : null}
    </div>
  )
}
