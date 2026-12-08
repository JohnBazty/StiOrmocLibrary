import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Download, Eye, Printer, ReceiptText, Search } from 'lucide-react'
import { RefreshButton } from '../../components/RefreshButton'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { Button, LumoDialog, NoticeBanner, PageHeader, SectionCard, StatusBadge, cn } from '../../components/ui'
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
} from './payments-api'
import { downloadServiceReceipt } from './ServiceChargesPanel'

function txStatusBadge(row: Transaction): { label: string; tone: 'success' | 'warning' | 'error' | 'neutral' } {
  if (row.status === 'Issued' || row.status === 'Succeeded' || row.status === 'Verified') {
    return { label: 'Recorded', tone: 'success' }
  }
  if (row.status === 'Pending') return { label: 'Awaiting review', tone: 'warning' }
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
  const [channel, setChannel] = useState('all')
  const [page, setPage] = useState(1)
  const [version, setVersion] = useState(0)
  const [data, setData] = useState<Awaited<ReturnType<typeof paymentsApi.transactions>> | null>(null)
  const [loadedKey, setLoadedKey] = useState('')
  const [error, setError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloading, setDownloading] = useState<string | null>(null)
  const [deliveries, setDeliveries] = useState<ReceiptDelivery[]>([])
  const [viewingProof, setViewingProof] = useState<{ row: Transaction; delivery: ReceiptDelivery | null } | null>(null)

  const filterKey = `${channel}|${search}|${page}`
  const prefix = getCurrentIdentity()?.role === 'Faculty' ? '/faculty' : '/student'
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  usePaymentUpdates(refresh)

  useEffect(() => {
    let active = true
    const currentKey = `${channel}|${search}|${page}`
    setError('')
    const timer = setTimeout(() => {
      void paymentsApi
        .transactions({ channel, search, page })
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
  }, [channel, search, page, version])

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

  const pages = Math.max(1, Math.ceil((data?.pagination.total ?? 0) / (data?.pagination.limit ?? 12)))

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Payment history"
        title="Transactions"
        description="View your recorded Cash and GCash payment receipts and track pending GCash submissions."
        action={<RefreshButton label="Refresh" onRefresh={refresh} variant="secondary" />}
      />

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
          Fines & Clearance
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
          <div role="group" aria-label="Transaction filters" className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All'],
                ['Online', 'GCash submissions'],
                ['Onsite', 'Recorded receipts'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={channel === value}
                onClick={() => {
                  setChannel(value)
                  setPage(1)
                }}
                className={cn(
                  'min-h-[38px] rounded-[6px] px-3 py-1.5 text-xs font-semibold transition',
                  channel === value
                    ? 'bg-[#0b5ea2] text-white'
                    : 'border border-[var(--sl-border)] bg-[var(--sl-surface)] text-[var(--sl-text)] hover:bg-[var(--sl-surface-subtle)]',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="relative flex min-w-[220px] flex-1 items-center sm:max-w-xs">
            <Search size={16} className="pointer-events-none absolute left-3 text-[var(--sl-text-secondary)]" aria-hidden="true" />
            <span className="sr-only">Search transactions</span>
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
            <NoticeBanner tone="error" title="Could not load transactions">
              <p>{error}</p>
              <Button variant="secondary" className="mt-3" onClick={refresh}>
                Try again
              </Button>
            </NoticeBanner>
          </div>
        ) : !data || loadedKey !== filterKey ? (
          <div role="status" className="p-6 text-sm text-[var(--sl-text-secondary)]">
            Loading transactions…
          </div>
        ) : data.items.length === 0 ? (
          <div className="space-y-3 p-8 text-center">
            <h2 className="text-base font-semibold text-[var(--sl-text)]">
              {channel === 'Online' && !search
                ? 'No pending or returned GCash submissions'
                : search || channel !== 'all'
                  ? 'No matching transactions'
                  : 'No transactions yet'}
            </h2>
            <p className="mx-auto max-w-md text-sm text-[var(--sl-text-secondary)]">
              {channel === 'Online' && !search
                ? 'Verified GCash payments appear under Recorded receipts. New GCash submissions waiting for staff verification appear here.'
                : 'Recorded counter payments and submitted GCash receipts appear here.'}
            </p>
            {search || channel !== 'all' ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('')
                  setChannel('all')
                  setPage(1)
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <ResponsiveTable label="Payment transactions">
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
                  {data.items.map(row => {
                    const badge = txStatusBadge(row)
                    const submissionMeta = row.payment as unknown as { gcashSubmission?: boolean; submissionId?: string } | null
                    const submissionId = submissionMeta?.gcashSubmission ? submissionMeta.submissionId : null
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

            {pages > 1 ? (
              <nav aria-label="Transaction pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] px-4 py-3 text-xs">
                <span className="tabular-nums text-[var(--sl-text-secondary)]">
                  {data.pagination.total} matching transaction{data.pagination.total === 1 ? '' : 's'}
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
