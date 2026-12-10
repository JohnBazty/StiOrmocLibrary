import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Clock, Download, Eye, Printer, ReceiptText, Search } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { Button, LumoDialog, NoticeBanner, PageHeader, SectionCard, StatCard, StatusBadge, cn } from '../../components/ui'
import { getCurrentIdentity } from '../auth/auth-storage'
import { finesApi } from '../fines/fines-api'
import { fineDate } from '../fines/fine-format'
import { printingApi } from '../printing/printing-api'
import { usePaymentUpdates } from './payment-updates'
import {
  formatGcashReference,
  paymentMoney,
  paymentsApi,
  receiptDeliveryApi,
  type ReceiptDelivery,
  type Transaction,
  type TransactionStatusFilter,
} from './payments-api'
import { downloadServiceReceipt } from './ServiceChargesPanel'

function rowStatusGroup(row: Transaction): Exclude<TransactionStatusFilter, 'all'> {
  if (['Issued', 'Succeeded', 'Verified', 'Completed'].includes(row.status)) return 'paid'
  if (['Pending', 'ReceiptGenerated', 'Requested', 'Approved', 'Active', 'Creating', 'Prepared', 'Review', 'Unpaid', 'Partially Paid', 'Accruing'].includes(row.status)) {
    return 'pending'
  }
  return 'other'
}

function txStatusBadge(row: Transaction): { label: string; tone: 'success' | 'warning' | 'error' | 'neutral' } {
  if (row.kind === 'PrintingRefund') {
    if (row.status === 'Completed') return { label: 'Refunded', tone: 'success' }
    if (row.status === 'Requested' || row.status === 'Approved') return { label: 'Pending review', tone: 'warning' }
    if (row.status === 'Rejected') return { label: 'Returned', tone: 'error' }
    return { label: row.status, tone: 'neutral' }
  }
  if (row.status === 'Unpaid' || row.status === 'Partially Paid' || row.status === 'Accruing') {
    return {
      label: row.status === 'Partially Paid' ? 'Partially paid' : row.status === 'Accruing' ? 'Accruing' : 'Unpaid',
      tone: 'warning',
    }
  }
  if (row.status === 'Issued' || row.status === 'Succeeded' || row.status === 'Verified' || row.status === 'Completed') {
    return { label: 'Paid', tone: 'success' }
  }
  if (['Pending', 'ReceiptGenerated', 'Requested', 'Approved', 'Active', 'Creating', 'Prepared', 'Review'].includes(row.status)) {
    return { label: 'Pending review', tone: 'warning' }
  }
  if (row.status === 'Rejected') return { label: 'Returned', tone: 'error' }
  if (row.status === 'Reversed') return { label: 'Reversed', tone: 'neutral' }
  return { label: row.status, tone: 'neutral' }
}

function methodLabel(method: string): string {
  if (method.toUpperCase() === 'GCASH') return 'GCash'
  return method
}

export function UserPaymentsPage() {
  const [params] = useSearchParams()
  const [search, setSearch] = useState(params.get('search') ?? '')
  const [statusFilter, setStatusFilter] = useState<TransactionStatusFilter>('all')
  const [page, setPage] = useState(1)
  const [version, setVersion] = useState(0)
  const [data, setData] = useState<Awaited<ReturnType<typeof paymentsApi.transactions>> | null>(null)
  const [loadedKey, setLoadedKey] = useState('')
  const [error, setError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloading, setDownloading] = useState<string | null>(null)
  const [deliveries, setDeliveries] = useState<ReceiptDelivery[]>([])
  const [viewingProof, setViewingProof] = useState<{ row: Transaction; delivery: ReceiptDelivery | null } | null>(null)

  const filterKey = `${statusFilter}|${search}|${page}`
  const prefix = getCurrentIdentity()?.role === 'Faculty' ? '/faculty' : '/student'
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  usePaymentUpdates(refresh)

  useEffect(() => {
    let active = true
    const currentKey = `${statusFilter}|${search}|${page}`
    setError('')
    const timer = setTimeout(() => {
      void paymentsApi
        .transactions({ status: statusFilter, search, page })
        .then(value => {
          if (active) {
            setData(value)
            setLoadedKey(currentKey)
          }
        })
        .catch(cause => {
          if (active) setError(cause instanceof Error ? cause.message : 'Transactions could not load. Try again.')
        })
      void receiptDeliveryApi
        .listForBorrower()
        .then(items => {
          if (active) setDeliveries(items)
        })
        .catch(() => undefined)
    }, search ? 250 : 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [statusFilter, search, page, version])

  async function download(row: Transaction) {
    if (downloading || !row.receiptId) return
    setDownloading(row.id)
    setDownloadError('')
    try {
      if (row.kind === 'Printing') {
        await printingApi.downloadReceipt({ print_receipt_id: row.receiptId, receipt_number: row.reference })
      } else if (row.kind === 'Other') {
        await downloadServiceReceipt(row.receiptId)
      } else {
        await finesApi.downloadReceipt(row.receiptId, row.reference)
      }
    } catch (cause) {
      setDownloadError(cause instanceof Error ? cause.message : 'The payment record could not download.')
    } finally {
      setDownloading(null)
    }
  }

  const visibleItems = data
    ? statusFilter === 'all'
      ? data.items
      : data.items.filter(row => rowStatusGroup(row) === statusFilter)
    : []
  const pages = Math.max(1, Math.ceil((data?.pagination.total ?? 0) / (data?.pagination.limit ?? 25)))
  const summary = data?.summary

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Payments & clearance"
        title="Payment records"
        description="Complete record of all your paid balances, pending payments for review, and refund records."
        action={<RefreshButton label="Refresh" onRefresh={refresh} variant="secondary" />}
      />

      {summary ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="All records" value={String(summary.totalRecords)} icon={ReceiptText} tone="info" />
          <StatCard
            label="Paid & recorded"
            value={paymentMoney(summary.paidCentavos)}
            note={`${summary.paidCount} record${summary.paidCount === 1 ? '' : 's'}`}
            icon={CheckCircle2}
            tone="success"
          />
          <StatCard
            label="Pending review"
            value={paymentMoney(summary.pendingCentavos)}
            note={`${summary.pendingCount} awaiting review`}
            icon={Clock}
            tone={summary.pendingCount > 0 ? 'warning' : 'neutral'}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-[var(--sl-text-secondary)]">Need to settle a charge?</span>
        <Link
          to={`${prefix}/printing`}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-1.5 font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
        >
          <Printer size={15} aria-hidden="true" />
          Printing service
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
        <Link
          to={`${prefix}/fines`}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] px-3 py-1.5 font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
        >
          <ReceiptText size={15} aria-hidden="true" />
          Fines &amp; Clearance
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>

      {downloadError ? (
        <NoticeBanner tone="error" title="Download failed">
          <p>{downloadError}</p>
        </NoticeBanner>
      ) : null}

      <SectionCard className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sl-border)] p-4">
          <div role="group" aria-label="Payment record filters" className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All records', summary?.totalRecords],
                ['paid', 'Paid / Recorded', summary?.paidCount],
                ['pending', 'Pending review', summary?.pendingCount],
                ['other', 'Returned / Reversed', summary?.returnedCount],
              ] as const
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                aria-pressed={statusFilter === value}
                onClick={() => {
                  setStatusFilter(value)
                  setPage(1)
                }}
                className={cn(
                  'inline-flex min-h-[38px] items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-semibold transition',
                  statusFilter === value
                    ? 'bg-[#0b5ea2] text-white'
                    : 'border border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)]',
                )}
              >
                <span>{label}</span>
                {typeof count === 'number' ? (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[11px] tabular-nums',
                      statusFilter === value ? 'bg-white/20 text-white' : 'bg-[var(--sl-surface-subtle)] text-[var(--sl-text-secondary)]',
                    )}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <label className="relative flex min-w-[220px] flex-1 items-center sm:max-w-xs">
            <Search size={16} className="pointer-events-none absolute left-3 text-[var(--sl-text-secondary)]" aria-hidden="true" />
            <span className="sr-only">Search payment records</span>
            <input
              type="search"
              placeholder="Search reference or service"
              value={search}
              maxLength={120}
              onChange={event => {
                setSearch(event.target.value)
                setPage(1)
              }}
              className="min-h-[40px] w-full rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-surface)] py-1.5 pl-9 pr-3 text-sm text-[var(--sl-text)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/25"
            />
          </label>
        </div>

        {error ? (
          <div className="p-5">
            <NoticeBanner tone="error" title="Could not load payment records">
              <p>{error}</p>
              <Button variant="secondary" className="mt-3" onClick={refresh}>
                Try again
              </Button>
            </NoticeBanner>
          </div>
        ) : !data || loadedKey !== filterKey ? (
          <div role="status" className="p-6 text-sm text-[var(--sl-text-secondary)]">
            Loading payment records…
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="space-y-3 p-8 text-center">
            <h2 className="text-base font-semibold text-[var(--sl-text)]">
              {statusFilter === 'pending' && !search
                ? 'No payments pending review'
                : statusFilter === 'paid' && !search
                  ? 'No paid records yet'
                  : statusFilter === 'other' && !search
                    ? 'No returned or reversed records'
                    : search || statusFilter !== 'all'
                      ? 'No matching payment records'
                      : 'No payment records yet'}
            </h2>
            <p className="mx-auto max-w-md text-sm text-[var(--sl-text-secondary)]">
              {statusFilter === 'pending' && !search
                ? 'Submitted GCash payments, generated GCash receipts, and refund requests waiting for staff review appear here.'
                : 'All paid Cash and GCash balances, pending GCash payments, and refund records appear here.'}
            </p>
            {search || statusFilter !== 'all' ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                  setPage(1)
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <ResponsiveTable label="Payment records">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="h-[44px] border-b border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] text-xs font-semibold text-[var(--sl-text-secondary)]">
                    <th className="px-3 py-2 first:pl-4">Date</th>
                    <th className="px-3 py-2">Service &amp; item</th>
                    <th className="px-3 py-2">Method</th>
                    <th className="px-3 py-2">Reference / Record #</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right last:pr-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sl-border)]">
                  {visibleItems.map(row => {
                    const badge = txStatusBadge(row)
                    const meta = row.payment as unknown as {
                      gcashSubmission?: boolean
                      submissionId?: string
                      mockGcashCheckout?: boolean
                      kind?: string
                      targetId?: number
                      printingRefund?: boolean
                      printRequest?: boolean
                      requestId?: number
                      openCharge?: boolean
                    } | null
                    const submissionId = meta?.gcashSubmission ? meta.submissionId : null
                    const mockCheckoutTarget =
                      meta?.mockGcashCheckout && meta.kind && meta.targetId
                        ? `/payments/gcash?kind=${encodeURIComponent(meta.kind)}&targetId=${encodeURIComponent(String(meta.targetId))}`
                        : null
                    const isPrintingRefund = Boolean(meta?.printingRefund || row.kind === 'PrintingRefund')
                    const isOpenPrintRequest = Boolean(meta?.printRequest)
                    const isOpenCharge = Boolean(meta?.openCharge)
                    return (
                      <tr key={row.id} className="hover:bg-[var(--sl-surface-subtle)]/60">
                        <td className="px-3 py-2.5 text-xs tabular-nums text-[var(--sl-text-secondary)] first:pl-4">
                          {fineDate(row.date)}
                        </td>
                        <td className="max-w-[200px] break-words px-3 py-2.5 text-xs font-medium text-[var(--sl-text)] sm:text-sm">
                          {row.description}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[var(--sl-text)] sm:text-sm">
                          {methodLabel(row.method)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums text-[var(--sl-text)]">
                          {/^\d{13}$/.test(row.reference) ? formatGcashReference(row.reference) : row.reference}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold tabular-nums text-[var(--sl-text)] sm:text-sm">
                          {paymentMoney(row.amountCentavos)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge tone={badge.tone} status={badge.label} />
                            {row.receiptDeliveryId ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#f0fdf4] px-2 py-0.5 text-[11px] font-semibold text-[#166534] ring-1 ring-inset ring-[#bbf7d0] dark:bg-[rgba(22,101,52,0.28)] dark:text-[#86efac]">
                                <CheckCircle2 size={11} aria-hidden="true" />
                                Proof sent
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right last:pr-4">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {row.receiptDeliveryId ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setViewingProof({
                                    row,
                                    delivery: deliveries.find(item => item.deliveryId === row.receiptDeliveryId) ?? null,
                                  })
                                }
                              >
                                <Eye size={14} aria-hidden="true" />
                                View proof
                              </Button>
                            ) : null}
                            {submissionId ? (
                              <Link
                                to={`/payments/result?submission=${encodeURIComponent(submissionId)}`}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
                              >
                                View status <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            ) : null}
                            {mockCheckoutTarget ? (
                              <Link
                                to={mockCheckoutTarget}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
                              >
                                Open receipt <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            ) : null}
                            {isPrintingRefund || isOpenPrintRequest ? (
                              <Link
                                to={`${prefix}/printing`}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
                              >
                                View print request <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            ) : null}
                            {isOpenCharge ? (
                              <Link
                                to={`${prefix}/fines`}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] px-2.5 py-1 text-xs font-semibold text-[#0b5ea2] hover:bg-[var(--sl-surface-subtle)]"
                              >
                                View charge <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            ) : null}
                            {row.receiptId ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={Boolean(downloading)}
                                aria-label={`Download ${row.reference}`}
                                onClick={() => void download(row)}
                              >
                                <Download size={14} aria-hidden="true" />
                                {downloading === row.id ? 'Downloading…' : 'Payment record'}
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

            <nav aria-label="Payment record pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] px-4 py-3 text-xs">
              <span className="tabular-nums text-[var(--sl-text-secondary)]">
                {data.pagination.total} matching record{data.pagination.total === 1 ? '' : 's'}
              </span>
              {pages > 1 ? (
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
              ) : null}
            </nav>
          </>
        )}
      </SectionCard>

      {viewingProof ? (
        <LumoDialog
          eyebrow={`Official record ${viewingProof.row.reference}`}
          title="Proof receipt from the library"
          description={viewingProof.row.description}
          onClose={() => setViewingProof(null)}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setViewingProof(null)}>
                Close
              </Button>
              {viewingProof.row.receiptId ? (
                <Button disabled={Boolean(downloading)} onClick={() => void download(viewingProof.row)}>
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
                <dd className="font-bold tabular-nums text-[var(--sl-text)]">{paymentMoney(viewingProof.row.amountCentavos)}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Method</dt>
                <dd className="font-semibold text-[var(--sl-text)]">{methodLabel(viewingProof.row.method)}</dd>
              </div>
              {viewingProof.delivery?.gcashReference ? (
                <div>
                  <dt className="text-xs text-[var(--sl-text-secondary)]">GCash reference</dt>
                  <dd className="font-mono font-semibold text-[var(--sl-text)]">
                    {formatGcashReference(viewingProof.delivery.gcashReference)}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs text-[var(--sl-text-secondary)]">Sent</dt>
                <dd className="tabular-nums text-[var(--sl-text)]">
                  {fineDate(viewingProof.delivery?.sentAt ?? viewingProof.row.receiptSentAt ?? viewingProof.row.date)}
                </dd>
              </div>
            </dl>

            {viewingProof.delivery?.messageNote ? (
              <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3 text-sm">
                <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Message from library personnel</p>
                <p className="mt-1 text-[var(--sl-text)]">{viewingProof.delivery.messageNote}</p>
              </div>
            ) : null}

            {(viewingProof.delivery?.hasStaffProofImage || viewingProof.row.hasStaffProofImage) && viewingProof.row.receiptDeliveryId ? (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Staff confirmation screenshot</p>
                <div className="flex justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-surface-subtle)] p-3">
                  <img
                    src={receiptDeliveryApi.proofImageUrl(viewingProof.row.receiptDeliveryId, 'user')}
                    alt="Staff payment confirmation screenshot"
                    className="max-h-96 w-auto rounded object-contain"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </LumoDialog>
      ) : null}
    </div>
  )
}
