import { formatLoanDate } from './loan-time'
import { BookOpen, CalendarPlus, PackageCheck, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, EmptyState, LumoDialog, NoticeBanner, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { OverdueFineBreakdownCard } from '../fines/OverdueFineBreakdownCard'
import { normalizeFineBreakdown } from '../fines/fine-breakdown-types'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { reservationApi } from '../reservations/reservation-api'
import { getCurrentIdentity } from '../auth/auth-storage'
import { circulationApi } from './circulation-api'
import type { CirculationMonitorData } from './types'
import { CancelBorrowRequestDialog } from './CancelBorrowRequestDialog'
import { ReportLostDialog } from './ReportLostDialog'
import { StaffRenewLoanDialog } from './StaffRenewLoanDialog'
import { CirculationDesk } from './CirculationDesk'
import { DamageCasesPanel } from './DamageCasesPanel'
import { RefreshButton } from '../../components/RefreshButton'

function formatDate(value: string | null) {
  return formatLoanDate(value, '—')
}

export function AdminCirculationMonitor() {
  const [data, setData] = useState<CirculationMonitorData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [returnBarcode, setReturnBarcode] = useState<{ value: string; key: number }>()
  const [borrowerRequest, setBorrowerRequest] = useState<{ reservationId?: number; transactionId?: number; key: number }>()
  const [deskBusy, setDeskBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'active' | 'overdue' | 'pending'>('all')
  const [cancelTarget, setCancelTarget] = useState<CirculationMonitorData['items'][number] | null>(null)
  const [cancelError, setCancelError] = useState('')
  const [cancelCartTarget, setCancelCartTarget] = useState<NonNullable<CirculationMonitorData['requests']>[number] | null>(null)
  const [cancelCartError, setCancelCartError] = useState('')
  const [lostTarget, setLostTarget] = useState<CirculationMonitorData['items'][number] | null>(null)
  const [renewTarget, setRenewTarget] = useState<CirculationMonitorData['items'][number] | null>(null)
  const [breakdownLoan, setBreakdownLoan] = useState<CirculationMonitorData['items'][number] | null>(null)
  const [lostError, setLostError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await circulationApi.monitor())
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Circulation records are unavailable.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const requestId = Number(new URLSearchParams(window.location.search).get('requestId'))
    if (Number.isSafeInteger(requestId) && requestId > 0) setBorrowerRequest({ reservationId: requestId, key: Date.now() })
  }, [])

  useEffect(() => {
    void load()
    const refresh = () => void load()
    const timer = window.setInterval(refresh, 5_000)
    window.addEventListener('smartlib:circulation-updated', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('smartlib:circulation-updated', refresh)
    }
  }, [load])

  async function markReady(item: NonNullable<CirculationMonitorData['requests']>[number]) {
    if (locked) return
    setBusyId(item.reservationId)
    setError('')
    setSuccess('')
    try {
      await reservationApi.adjustStatus(item.reservationId, 'ready_for_pickup')
      setSuccess(`${item.title} is marked ready for pickup. You can now start checkout when ${item.userName} arrives.`)
      await load()
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : 'The borrow request could not be marked ready.')
    } finally {
      setBusyId(null)
    }
  }

  async function cancelCart(reason: string) {
    if (!cancelCartTarget || locked) return
    const trimmed = reason.trim()
    if (!trimmed) {
      setCancelCartError('Enter a reason so the borrower knows why the handover was cancelled.')
      return
    }
    const target = cancelCartTarget
    setBusyId(target.reservationId)
    setCancelCartError('')
    setError('')
    try {
      await reservationApi.adjustStatus(target.reservationId, 'cancelled', trimmed)
      setCancelCartTarget(null)
      setSuccess(`Cart handover cancelled for ${target.title}. The borrower has been notified with the reason and the copy is available again.`)
      await load()
    } catch (reasonValue) {
      setCancelCartError(reasonValue instanceof Error ? reasonValue.message : 'The cart could not be cancelled.')
    } finally {
      setBusyId(null)
    }
  }

  async function penalty(transactionId: number) {
    setBusyId(transactionId)
    setError('')
    setSuccess('')
    try {
      const result = await circulationApi.calculatePenalty(transactionId)
      setSuccess(`Calculated penalty: ₱${result.amount.toFixed(2)}`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Penalty could not be calculated.')
    } finally {
      setBusyId(null)
    }
  }

  async function cancelPending(reason: string) {
    if (!cancelTarget || busyId !== null) return
    const target = cancelTarget
    setBusyId(target.transactionId)
    setCancelError('')
    setError('')
    setSuccess('')
    try {
      await circulationApi.cancelRequest(target.transactionId, reason)
      setData(current =>
        current
          ? {
              ...current,
              summary: { ...current.summary, pendingClaims: Math.max(0, current.summary.pendingClaims - 1) },
              items: current.items.filter(item => item.transactionId !== target.transactionId),
            }
          : current,
      )
      setCancelTarget(null)
      setSuccess(`${target.title} pending claim was cancelled and released.`)
      window.dispatchEvent(new Event('smartlib:circulation-updated'))
      await load()
    } catch (reasonValue) {
      setCancelError(reasonValue instanceof Error ? reasonValue.message : 'The pending request could not be cancelled.')
    } finally {
      setBusyId(null)
    }
  }

  async function reportLost() {
    if (!lostTarget || busyId !== null) return
    setBusyId(lostTarget.transactionId)
    setLostError('')
    setError('')
    setSuccess('')
    try {
      const result = await circulationApi.reportLost(lostTarget.transactionId)
      setSuccess(
        result.alreadyReported
          ? 'This loss is already awaiting staff review.'
          : 'Loss reported and borrower notified. Review it in Clearance management.',
      )
      setLostTarget(null)
      await load()
    } catch (reason) {
      setLostError(reason instanceof Error ? reason.message : 'The loss could not be reported.')
    } finally {
      setBusyId(null)
    }
  }

  const lanes = useMemo(
    () => ({
      pending:
        data?.items.filter(
          item => item.status === 'Pending' && !data.requests?.some(request => request.reservationId === item.reservationId),
        ) ?? [],
      active: data?.items.filter(item => ['Borrowed', 'Active', 'Reported lost'].includes(item.status)) ?? [],
      overdue: data?.items.filter(item => item.status === 'Overdue') ?? [],
    }),
    [data],
  )

  const openItems =
    data?.items.filter(
      item =>
        ['Pending', 'Borrowed', 'Active', 'Overdue', 'Reported lost'].includes(item.status) &&
        !(item.status === 'Pending' && data.requests?.some(request => request.reservationId === item.reservationId)),
    ) ?? []

  const normalizedQuery = query.trim().toLowerCase()
  const matchesQuery = (item: CirculationMonitorData['items'][number]) =>
    [item.userName, item.schoolId, item.title, item.barcode, item.accessionNumber ?? ''].some(value =>
      value.toLowerCase().includes(normalizedQuery),
    )
  const overdueItems = lanes.overdue.filter(matchesQuery)
  const nonOverdueItems = (filter === 'all' ? openItems.filter(item => item.status !== 'Overdue') : filter === 'overdue' ? [] : lanes[filter]).filter(matchesQuery)
  const pickups = (data?.requests ?? []).filter(item =>
    [item.userName, item.schoolId, item.title, item.barcode].some(value => value.toLowerCase().includes(normalizedQuery)),
  )
  const workspace = getCurrentIdentity()?.role === 'Staff' ? '/staff' : '/librarian'
  const locked = deskBusy || busyId !== null
  const showPickups = (filter === 'all' || filter === 'pending') && pickups.length > 0
  const showOverdue = (filter === 'all' || filter === 'overdue') && overdueItems.length > 0
  const showNonOverdue = filter !== 'overdue' && (nonOverdueItems.length > 0 || (!showPickups && !showOverdue))
  const hasFilters = Boolean(normalizedQuery) || filter !== 'all'

  const renderLoanRow = (item: CirculationMonitorData['items'][number]) => (
    <tr
      key={item.transactionId}
      className={item.status === 'Overdue' ? 'bg-[#fef2f2]/45 align-top dark:bg-[rgba(180,35,24,0.10)]' : 'align-top'}
    >
      <td className="px-5 py-3.5">
        <p className="font-semibold text-[var(--sl-text-header)]">{item.title}</p>
        <p className="mt-0.5 break-all font-mono text-xs text-[var(--sl-text-muted)]">{item.barcode}</p>
      </td>
      <td className="px-4 py-3.5">
        <p className="font-medium text-[var(--sl-text)]">{item.userName}</p>
        <p className="mt-0.5 text-xs text-[var(--sl-text-muted)]">{item.schoolId}</p>
      </td>
      <td className="px-4 py-3.5">
        <StatusBadge
          status={
            item.status === 'Pending'
              ? item.reservationId
                ? 'In request queue'
                : 'Pending pickup'
              : item.status
          }
        />
      </td>
      <td className="px-4 py-3.5 text-xs text-[var(--sl-text-secondary)] tabular-nums">
        <p>{item.status === 'Pending' ? `Requested ${formatDate(item.requestedAt)}` : `Due ${formatDate(item.dueDate)}`}</p>
        {item.status !== 'Pending' && typeof item.renewalCount === 'number' ? (
          <p className="mt-1 text-[var(--sl-text-muted)]">
            Renewed {item.renewalCount} of {item.maxRenewals}
            {item.lastRenewalDecisionSource ? ` · Last renewal: ${item.lastRenewalDecisionSource}` : ''}
          </p>
        ) : null}
      </td>
      <td className="px-5 py-3.5">
        <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
          {item.status === 'Pending' && item.reservationId ? (
            <a
              href={`${workspace}/reservations`}
              className="inline-flex min-h-8 items-center justify-center rounded-[6px] bg-[#0b5ea2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#094e87]"
            >
              Prepare request
            </a>
          ) : item.status === 'Pending' ? (
            <Button
              size="sm"
              disabled={locked}
              onClick={() => {
                setError('')
                setSuccess('')
                setBorrowerRequest(previous => ({
                  ...(item.reservationId ? { reservationId: item.reservationId } : { transactionId: item.transactionId }),
                  key: (previous?.key ?? 0) + 1,
                }))
              }}
            >
              <BookOpen size={14} aria-hidden="true" /> Start checkout
            </Button>
          ) : item.status.toLowerCase().includes('lost') ? (
            <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
              Reported lost
            </span>
          ) : (
            <Button
              size="sm"
              disabled={locked}
              onClick={() => {
                setError('')
                setSuccess('')
                setReturnBarcode(previous => ({ value: item.barcode, key: (previous?.key ?? 0) + 1 }))
              }}
            >
              Return book
            </Button>
          )}
          {!item.status.toLowerCase().includes('lost') ? (
            <details className="text-right text-xs">
              <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-[6px] px-2.5 py-1 font-semibold text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]">
                More actions
              </summary>
              <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                {item.status === 'Pending' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={locked}
                    onClick={() => {
                      setCancelError('')
                      setCancelTarget(item)
                    }}
                  >
                    Cancel request
                  </Button>
                ) : (
                  <>
                    {item.canRequestRenewal && item.status === 'Borrowed' ? (
                      <Button size="sm" variant="secondary" disabled={locked} onClick={() => setRenewTarget(item)}>
                        <CalendarPlus size={13} aria-hidden="true" /> Renew on behalf
                      </Button>
                    ) : null}
                    {item.status === 'Overdue' ? (
                      <Button size="sm" variant="secondary" disabled={locked} onClick={() => void penalty(item.transactionId)}>
                        Calculate penalty
                      </Button>
                    ) : null}
                    {normalizeFineBreakdown(item.fineBreakdown) ? (
                      <Button size="sm" variant="secondary" onClick={() => setBreakdownLoan(item)}>
                        Fine breakdown
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={locked}
                      onClick={() => {
                        setLostError('')
                        setLostTarget(item)
                      }}
                    >
                      Report lost
                    </Button>
                  </>
                )}
              </div>
            </details>
          ) : null}
        </div>
      </td>
    </tr>
  )

  return (
    <>
      <PageHeader
        eyebrow="Library counter"
        title="Borrow & return"
        description="Scan borrowers and copies at the counter, hand over ready pickups, and process returns (Philippine time)."
        action={
          <RefreshButton onRefresh={() => load()} variant="secondary" />
        }
      />
      {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}
      {success ? <NoticeBanner tone="success">{success}</NoticeBanner> : null}

      <CirculationDesk
        onChanged={() => void load()}
        returnBarcode={returnBarcode}
        borrowerRequest={borrowerRequest}
        onBusyChange={setDeskBusy}
      />

      <SectionCard className="mb-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--sl-text-header)]">Counter queue &amp; open loans</h2>
            <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
              {data?.summary.returnedToday ?? 0} returned today · Ready handovers and overdue accounts are shown in separate tables below.
            </p>
          </div>
          <label className="relative block w-full sm:w-80">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sl-text-muted)]" aria-hidden="true" />
            <span className="sr-only">Search loans</span>
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search book, borrower, Student or Employee ID or barcode"
              className="sl-input pl-9"
            />
          </label>
        </div>
        <div role="group" aria-label="Loan filters" className="mt-3 flex flex-wrap gap-1.5">
          {(
            [
              ['all', 'All open', openItems.length + (data?.requests?.length ?? 0)],
              ['active', 'Borrowed', lanes.active.length],
              ['overdue', 'Overdue', lanes.overdue.length],
              ['pending', 'Pending pickup', lanes.pending.length + (data?.requests?.length ?? 0)],
            ] as const
          ).map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-[6px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === value
                  ? 'border-[#0b5ea2] bg-[#0b5ea2] text-white'
                  : 'border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-subtle)] hover:text-[var(--sl-text-header)]'
              }`}
            >
              <span>{label}</span>
              <span className={`rounded-full px-1.5 py-0.2 tabular-nums ${filter === value ? 'bg-white/20 text-white' : 'bg-[var(--sl-bg-subtle)] text-[var(--sl-text-muted)]'}`}>
                {count}
              </span>
            </button>
          ))}
        </div>
      </SectionCard>

      {showPickups ? (
        <SectionCard className="mb-5 overflow-hidden border-t-[3px] border-t-[#0b5ea2]">
          <div className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-5 py-3">
            <h3 className="font-display text-sm font-semibold text-[var(--sl-text-header)]">
              Ready for counter handover ({pickups.length})
            </h3>
            <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
              Cart requests and ready reservations waiting for physical handover at the counter.
            </p>
          </div>
          <ResponsiveTable label="Ready for counter handover">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-elevated)]">
                <tr>
                  <th scope="col" className="px-5 py-2.5">Book &amp; barcode</th>
                  <th scope="col" className="px-4 py-2.5">Borrower</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5">Pickup window</th>
                  <th scope="col" className="px-5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sl-border)]">
                {pickups.map(item => {
                  const needsMarkReady = item.requestKind === 'CartHandover' && item.reservationStatus === 'approved'
                  return (
                  <tr key={`request-${item.reservationId}`} className="align-middle">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-[var(--sl-text-header)]">{item.title}</p>
                      <p className="mt-0.5 break-all font-mono text-xs text-[var(--sl-text-muted)]">{item.barcode}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-[var(--sl-text)]">{item.userName}</p>
                      <p className="mt-0.5 text-xs text-[var(--sl-text-muted)]">{item.schoolId}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        status={
                          needsMarkReady
                            ? 'Preparing'
                            : item.requestKind === 'CartHandover'
                              ? 'Ready for pickup'
                              : 'Ready for pickup'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--sl-text-secondary)]">
                      <p>
                        {needsMarkReady
                          ? 'Borrow request sent to desk'
                          : item.pickupDeadline
                            ? `Collect by ${formatDate(item.pickupDeadline)}`
                            : 'Ready at counter'}
                      </p>
                      <p className="mt-0.5 text-[var(--sl-text-muted)]">
                        {needsMarkReady ? 'Mark ready before starting checkout' : 'No loan started yet'}
                      </p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {needsMarkReady ? (
                          <Button
                            size="sm"
                            disabled={locked}
                            onClick={() => void markReady(item)}
                          >
                            <PackageCheck size={14} aria-hidden="true" /> Mark ready
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            disabled={locked}
                            onClick={() => {
                              setError('')
                              setSuccess('')
                              setBorrowerRequest(previous => ({
                                reservationId: item.reservationId,
                                key: (previous?.key ?? 0) + 1,
                              }))
                            }}
                          >
                            <BookOpen size={14} aria-hidden="true" /> Start checkout
                          </Button>
                        )}
                        {item.requestKind === 'CartHandover' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={locked}
                            onClick={() => {
                              setCancelCartError('')
                              setCancelCartTarget(item)
                            }}
                          >
                            Cancel handover
                          </Button>
                        ) : (
                          <a
                            href={`${workspace}/reservations`}
                            className="inline-flex min-h-8 items-center rounded-[6px] px-2.5 text-xs font-semibold text-[#0b5ea2] hover:bg-[var(--sl-bg-hover)] dark:text-[#93c5fd]"
                          >
                            Manage reservation
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTable>
        </SectionCard>
      ) : null}

      {showOverdue ? (
        <SectionCard className="mb-5 overflow-hidden border-t-[3px] border-t-[#b42318]">
          <div className="border-b border-[var(--sl-border)] bg-[#fef2f2]/60 px-5 py-3 dark:bg-[rgba(180,35,24,0.14)]">
            <h3 className="font-display text-sm font-semibold text-[#991b1b] dark:text-[#fca5a5]">
              Overdue accounts ({overdueItems.length})
            </h3>
            <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
              Loans past their due cutoff. Process returns, calculate penalties, or report lost copies.
            </p>
          </div>
          <ResponsiveTable label="Overdue accounts">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
                <tr>
                  <th scope="col" className="px-5 py-2.5">Book &amp; barcode</th>
                  <th scope="col" className="px-4 py-2.5">Borrower</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5">Due date</th>
                  <th scope="col" className="px-5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sl-border)]">
                {overdueItems.map(renderLoanRow)}
              </tbody>
            </table>
          </ResponsiveTable>
        </SectionCard>
      ) : null}

      {showNonOverdue || (filter === 'overdue' && !overdueItems.length) ? (
        <SectionCard className="overflow-hidden">
          <div className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-5 py-3">
            <h3 className="font-display text-sm font-semibold text-[var(--sl-text-header)]">
              {filter === 'overdue' ? 'Overdue accounts (0)' : `Active borrowed & pending loans (${nonOverdueItems.length})`}
            </h3>
          </div>
          {loading && !data ? (
            <p role="status" className="p-8 text-center text-sm text-[var(--sl-text-secondary)]">
              Loading loans…
            </p>
          ) : nonOverdueItems.length ? (
            <ResponsiveTable label="Open circulation loans">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
                  <tr>
                    <th scope="col" className="px-5 py-2.5">Book &amp; barcode</th>
                    <th scope="col" className="px-4 py-2.5">Borrower</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5">Due / requested</th>
                    <th scope="col" className="px-5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sl-border)]">
                  {nonOverdueItems.map(renderLoanRow)}
                </tbody>
              </table>
            </ResponsiveTable>
          ) : (
            <EmptyState
              title={
                showPickups
                  ? 'Borrowed books will appear here after handover.'
                  : normalizedQuery
                    ? 'No loans match your search.'
                    : 'No loans in this view.'
              }
              description={
                hasFilters
                  ? 'Try clearing your search or switching back to All open loans.'
                  : 'Scan a borrower ID or book barcode at the counter above to start a checkout.'
              }
              action={
                hasFilters ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setQuery('')
                      setFilter('all')
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          )}
        </SectionCard>
      ) : null}

      <DamageCasesPanel />

      {cancelTarget ? (
        <CancelBorrowRequestDialog
          title={cancelTarget.title}
          busy={busyId === cancelTarget.transactionId}
          error={cancelError}
          onCancel={() => {
            if (busyId === null) setCancelTarget(null)
          }}
          onConfirm={reason => void cancelPending(reason)}
        />
      ) : null}
      {cancelCartTarget ? (
        <CancelBorrowRequestDialog
          title={cancelCartTarget.title}
          busy={busyId === cancelCartTarget.reservationId}
          error={cancelCartError}
          requireReason
          eyebrow="Counter handover"
          dialogTitle="Cancel handover?"
          confirmLabel="Cancel handover"
          keepLabel="Keep handover"
          placeholder="Explain why this handover is being cancelled (e.g. Borrower did not arrive or copy unavailable)"
          onCancel={() => {
            if (busyId === null) setCancelCartTarget(null)
          }}
          onConfirm={reason => void cancelCart(reason)}
        />
      ) : null}
      {renewTarget ? (
        <StaffRenewLoanDialog
          transactionId={renewTarget.transactionId}
          title={renewTarget.title}
          borrowerName={renewTarget.userName}
          onCancel={() => setRenewTarget(null)}
          onSuccess={decision => {
            setRenewTarget(null)
            setSuccess(`${renewTarget.title} was renewed for ${renewTarget.userName} until ${formatDate(decision.newDueAt)}.`)
            window.dispatchEvent(new Event('smartlib:circulation-updated'))
            void load()
          }}
        />
      ) : null}
      {lostTarget ? (
        <ReportLostDialog
          title={lostTarget.title}
          busy={busyId === lostTarget.transactionId}
          error={lostError}
          onCancel={() => {
            if (busyId === null) setLostTarget(null)
          }}
          onConfirm={() => void reportLost()}
        />
      ) : null}
      {breakdownLoan ? (
        <LumoDialog
          eyebrow="Loan fine breakdown"
          title={breakdownLoan.title}
          size="md"
          onClose={() => setBreakdownLoan(null)}
          footer={<Button onClick={() => setBreakdownLoan(null)}>Close</Button>}
        >
          <p className="mb-3 text-xs text-[var(--sl-text-secondary)]">
            {breakdownLoan.userName} ({breakdownLoan.schoolId}) · {breakdownLoan.status}
          </p>
          <OverdueFineBreakdownCard
            breakdown={normalizeFineBreakdown(breakdownLoan.fineBreakdown)}
            mode="finalized"
            dueAt={breakdownLoan.dueDate}
            evaluatedAt={breakdownLoan.returnDate}
          />
        </LumoDialog>
      ) : null}
    </>
  )
}
