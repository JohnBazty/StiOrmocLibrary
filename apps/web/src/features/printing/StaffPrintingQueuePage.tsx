import { useCallback, useEffect, useState } from 'react'
import { Download, Eye, Printer, WalletCards } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import {
  Button,
  NoticeBanner,
  PageHeader,
  SectionCard,
  StatusBadge,
} from '../../components/ui'
import { usePaymentUpdates } from '../payments/payment-updates'
import { PrintCounterPaymentDialog } from './PrintCounterPaymentDialog'
import { PrintGcashReviewDialog } from './PrintGcashReviewDialog'
import { PrintingInvoice } from './PrintingInvoice'
import { printingApi, type PrintRequest } from './printing-api'

export function StaffPrintingQueuePage() {
  const [rows, setRows] = useState<PrintRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [payingRow, setPayingRow] = useState<PrintRequest | null>(null)
  const [gcashReviewRow, setGcashReviewRow] = useState<PrintRequest | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await printingApi.queue({ q: '', status: '', payment: '' })
      setRows(result.rows)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load the printing queue.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  usePaymentUpdates(load, 15000)

  async function advance(row: PrintRequest, status: string) {
    setBusy(true)
    setError('')
    try {
      await printingApi.status(row.request_id, status)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update the print job.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Staff operations"
        title="Printing queue"
        description="Verify Printing GCash receipts, receive counter payments, download documents, and advance print jobs."
        action={<RefreshButton onRefresh={load} variant="secondary" disabled={loading || busy} />}
      />

      {error ? (
        <NoticeBanner tone="error" title="Could not update printing queue">
          <p>{error}</p>
        </NoticeBanner>
      ) : null}

      <SectionCard className="overflow-hidden">
        {loading && rows.length === 0 ? (
          <p role="status" className="p-6 text-sm text-[var(--sl-text-secondary)]">
            Loading printing queue…
          </p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-sm text-[var(--sl-text-secondary)]">No print jobs in the queue.</p>
        ) : (
          <ResponsiveTable label="Staff printing queue">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-[44px] border-b border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] text-xs font-semibold text-[var(--sl-text-secondary)]">
                  <th className="px-4 py-2">Request &amp; document</th>
                  <th className="px-4 py-2">Borrower</th>
                  <th className="px-4 py-2">Specs</th>
                  <th className="px-4 py-2">Payment</th>
                  <th className="px-4 py-2">Job status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sl-border)]">
                {rows.map(row => {
                  const unpaid = ['Unpaid', 'Partially Paid'].includes(row.payment_status) && row.job_status !== 'Cancelled'
                  const hasRefundHold = Boolean(row.open_refund_id)
                  const canStart = row.job_status === 'Pending' && row.payment_status === 'Paid'
                  return (
                    <tr key={row.request_id} className="align-top hover:bg-[var(--sl-surface-subtle)]/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--sl-text)]">
                          #{row.request_id} · {row.file_name}
                        </div>
                        <PrintingInvoice request={row} admin />
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--sl-text)]">{row.full_name || 'Borrower'}</div>
                        <div className="font-mono text-xs text-[var(--sl-text-secondary)]">{row.school_id}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-[var(--sl-text-secondary)]">
                        {row.page_count}p × {row.number_of_copies} · {row.print_type} · {row.paper_size}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold tabular-nums text-[var(--sl-text)]">
                          ₱{Number(row.calculated_cost).toFixed(2)}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={row.payment_status} />
                          {row.pending_gcash_submission_id ? (
                            <button
                              type="button"
                              onClick={() => setGcashReviewRow(row)}
                              className="inline-flex items-center rounded-full bg-[#fffbeb] px-2.5 py-0.5 text-xs font-semibold text-[#92400e] ring-1 ring-inset ring-[#b45309]/25 hover:underline dark:bg-[rgba(180,83,9,0.24)] dark:text-[#fcd34d]"
                            >
                              GCash awaiting review
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1.5">
                          <StatusBadge status={row.job_status} />
                          {hasRefundHold ? (
                            <span className="inline-flex items-center rounded-full bg-[#fffbeb] px-2.5 py-0.5 text-xs font-semibold text-[#92400e] ring-1 ring-inset ring-[#b45309]/30 dark:bg-[rgba(180,83,9,0.28)] dark:text-[#fcd34d]">
                              Refund requested — do not print
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void printingApi.downloadDocument(row).catch(cause =>
                                setError(cause instanceof Error ? cause.message : 'Unable to download document.'),
                              )
                            }
                          >
                            <Download size={14} aria-hidden="true" />
                            Download
                          </Button>

                          {row.pending_gcash_submission_id ? (
                            <Button size="sm" onClick={() => setGcashReviewRow(row)}>
                              <Eye size={14} aria-hidden="true" />
                              Review GCash
                            </Button>
                          ) : null}

                          {unpaid ? (
                            <Button size="sm" variant="secondary" onClick={() => setPayingRow(row)}>
                              <WalletCards size={14} aria-hidden="true" />
                              Receive payment
                            </Button>
                          ) : null}

                          {canStart ? (
                            <Button
                              size="sm"
                              disabled={busy || hasRefundHold}
                              title={hasRefundHold ? 'Printing is paused because a refund was requested.' : undefined}
                              onClick={() => void advance(row, 'Printing')}
                            >
                              <Printer size={14} aria-hidden="true" />
                              Start printing
                            </Button>
                          ) : null}

                          {row.job_status === 'Printing' ? (
                            <Button size="sm" disabled={busy} onClick={() => void advance(row, 'Ready for Pickup')}>
                              Mark ready
                            </Button>
                          ) : null}

                          {row.job_status === 'Ready for Pickup' ? (
                            <Button size="sm" disabled={busy} onClick={() => void advance(row, 'Completed')}>
                              Confirm pickup
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </SectionCard>

      {payingRow ? (
        <PrintCounterPaymentDialog
          row={payingRow}
          onClose={() => setPayingRow(null)}
          onSaved={load}
        />
      ) : null}

      {gcashReviewRow?.pending_gcash_submission_id ? (
        <PrintGcashReviewDialog
          submissionId={gcashReviewRow.pending_gcash_submission_id}
          request={gcashReviewRow}
          onClose={() => setGcashReviewRow(null)}
          onUpdated={load}
        />
      ) : null}
    </div>
  )
}
