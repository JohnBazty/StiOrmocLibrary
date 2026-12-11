import { StatusBadge } from '../../components/ui'
import {
  formatManilaDate,
  formatManilaDateTime,
  formatPhp,
  type OverdueFineBreakdown,
} from './fine-breakdown-types'

type Props = {
  breakdown: OverdueFineBreakdown | null | undefined
  mode?: 'estimated' | 'finalized'
  dueAt?: string | null
  evaluatedAt?: string | null
  emptyMessage?: string
  compact?: boolean
}

export function OverdueFineBreakdownCard({
  breakdown,
  mode,
  dueAt,
  evaluatedAt,
  emptyMessage = 'Fine breakdown details will be provided by the server when the backend calculation service responds.',
  compact = false,
}: Props) {
  const effectiveMode = mode ?? breakdown?.mode ?? 'estimated'
  const isFinal = effectiveMode === 'finalized'

  if (!breakdown) {
    return (
      <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/40 p-3.5 text-xs text-[var(--sl-text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--sl-text-header)]">
            {isFinal ? 'Finalized fine calculation' : 'Estimated fine calculation'}
          </span>
          <StatusBadge status={isFinal ? 'Finalized' : 'Estimated'} tone="info" />
        </div>
        <p className="mt-1.5 leading-5">{emptyMessage}</p>
      </div>
    )
  }

  const effectiveDue = breakdown.dueAt ?? dueAt
  const effectiveEvaluated = breakdown.evaluatedAt ?? evaluatedAt
  const returnTimeLabel = isFinal ? 'Recorded return time' : 'Proposed return time'

  return (
    <section
      aria-label={isFinal ? 'Finalized fine calculation breakdown' : 'Estimated fine calculation breakdown'}
      className="rounded-xl border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] p-4 text-sm text-[var(--sl-text)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sl-border)] pb-2.5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--sl-text-muted)]">
            {isFinal ? 'Finalized overdue calculation' : 'Estimated return preview'}
          </p>
          <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
            Cumulative open-hour &amp; open-day fine ({breakdown.timezone})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            status={breakdown.isOverdue ? 'Overdue' : 'On time'}
            tone={breakdown.isOverdue ? 'warning' : 'success'}
          />
          <StatusBadge
            status={isFinal ? 'Finalized' : 'Estimated preview'}
            tone={isFinal ? 'success' : 'info'}
          />
        </div>
      </div>

      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <div className="rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/40 px-3 py-2">
          <dt className="text-[11px] font-medium text-[var(--sl-text-muted)]">Exact due date &amp; time</dt>
          <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)] tabular-nums">
            {formatManilaDateTime(effectiveDue)}
          </dd>
        </div>
        <div className="rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/40 px-3 py-2">
          <dt className="text-[11px] font-medium text-[var(--sl-text-muted)]">{returnTimeLabel}</dt>
          <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)] tabular-nums">
            {formatManilaDateTime(effectiveEvaluated)}
          </dd>
        </div>
      </dl>

      {!breakdown.isOverdue && breakdown.finalAmount === 0 && breakdown.hourlyByDate.length === 0 ? (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs">
          <span className="font-medium text-emerald-900 dark:text-emerald-200">
            Returned on or before the due cutoff. No overdue fine applies.
          </span>
          <strong className="text-sm font-bold tabular-nums text-emerald-950 dark:text-emerald-100">
            {formatPhp(0)}
          </strong>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {breakdown.hourlyByDate.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-[var(--sl-border)]">
              <table className={`w-full text-left ${compact ? 'text-[11px]' : 'text-xs'}`}>
                <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] text-[var(--sl-text-secondary)]">
                  <tr>
                    <th scope="col" className="px-2.5 py-2">Operating date</th>
                    <th scope="col" className="px-2.5 py-2">Open hours</th>
                    <th scope="col" className="px-2.5 py-2 text-right">Hours</th>
                    <th scope="col" className="px-2.5 py-2 text-right">Rate</th>
                    <th scope="col" className="px-2.5 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sl-border)]">
                  {breakdown.hourlyByDate.map((row) => (
                    <tr key={row.date}>
                      <td className="px-2.5 py-1.5 font-medium text-[var(--sl-text-header)] tabular-nums">
                        {formatManilaDate(row.date)}
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--sl-text-secondary)] tabular-nums">
                        {row.closedReason
                          ? row.closedReason
                          : row.operatingHours ?? 'Library operating hours'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums">
                        {row.billableHours} {row.billableHours === 1 ? 'hr' : 'hrs'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums text-[var(--sl-text-secondary)]">
                        {formatPhp(row.rate)}/hr
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums text-[var(--sl-text-header)]">
                        {formatPhp(row.subtotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <dl className="divide-y divide-[var(--sl-border)] rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/25 text-xs">
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-[var(--sl-text-secondary)]">
                Hourly charge ({breakdown.totalBillableHours}{' '}
                {breakdown.totalBillableHours === 1 ? 'hr' : 'hrs'} × {formatPhp(breakdown.hourlyRate)}/hr)
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text-header)]">
                {formatPhp(breakdown.hourlySubtotal)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-[var(--sl-text-secondary)]">
                Daily charge ({breakdown.billableDays} open{' '}
                {breakdown.billableDays === 1 ? 'day' : 'days'} × {formatPhp(breakdown.dailyRate)}/day)
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text-header)]">
                {formatPhp(breakdown.dailySubtotal)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-[var(--sl-text-secondary)]">Combined amount before maximum adjustment</dt>
              <dd className="font-semibold tabular-nums text-[var(--sl-text-header)]">
                {formatPhp(breakdown.combinedBeforeCap)}
              </dd>
            </div>
            {breakdown.maximumFine !== null || breakdown.capAdjustment > 0 ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <dt className="text-[var(--sl-text-secondary)]">
                  Maximum fine cap
                  {breakdown.maximumFine !== null ? ` (${formatPhp(breakdown.maximumFine)})` : ''}
                  {breakdown.capApplied || breakdown.capAdjustment > 0 ? ' adjustment' : ''}
                </dt>
                <dd className="font-semibold tabular-nums text-[var(--sl-text-header)]">
                  {breakdown.capAdjustment > 0 ? `−${formatPhp(breakdown.capAdjustment)}` : formatPhp(0)}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-2 bg-[#0b5ea2]/8 px-3 py-2.5 dark:bg-sky-500/15">
              <dt className="text-sm font-bold text-[var(--sl-text-header)]">
                {isFinal ? 'Final recorded fine' : 'Final estimated fine'}
              </dt>
              <dd className="text-base font-bold tabular-nums text-[#0b5ea2] dark:text-[#FFF200]">
                {formatPhp(breakdown.finalAmount)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {breakdown.notes ? (
        <p className="mt-2.5 text-xs text-[var(--sl-text-secondary)]">{breakdown.notes}</p>
      ) : null}
    </section>
  )
}
