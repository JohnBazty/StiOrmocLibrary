import { TimeField12, formatTime12 } from '../../components/TimeField12'
import { validateDateRange, validateTimeRange } from '../../lib/date-time-validation'
import { AlertTriangle, CalendarClock, Plus, ScrollText, Shield, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { RequiredMark, Button, FieldTooltip, NoticeBanner, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { borrowingPoliciesApi } from './borrowing-policies-api'
import type { BorrowingPolicyList, BorrowingPolicyVersion, PublishBorrowingPolicyInput } from './types'
import { RefreshButton } from '../../components/RefreshButton'

const field = 'h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-[#0b5ea2] focus:ring-4 focus:ring-[#0b5ea2]/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'

function todayCampusDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

const deskHours = (opens?: string | null, closes?: string | null) => opens && closes ? `${formatTime12(opens)} to ${formatTime12(closes)}` : 'Any time'

function fromVersion(version: BorrowingPolicyVersion | null): PublishBorrowingPolicyInput {
  return {
    effectiveOn: todayCampusDate(),
    studentMaxActiveBooks: version?.studentMaxActiveBooks ?? 2,
    facultyMaxActiveBooks: version?.facultyMaxActiveBooks ?? null,
    borrowingDays: version?.borrowingDays ?? 1,
    dueTimeCutoff: (version?.dueTimeCutoff ?? '08:59:00').slice(0, 5),
    maxRenewals: version?.maxRenewals ?? 1,
    renewalExtensionDays: version?.renewalExtensionDays ?? 1,
    facultyMaxRenewals: version?.facultyMaxRenewals ?? null,
    facultyRenewalExtensionDays: version?.facultyRenewalExtensionDays ?? null,
    studentMaxActiveReservations: version?.studentMaxActiveReservations ?? 2,
    facultyMaxActiveReservations: version?.facultyMaxActiveReservations ?? null,
    blockRenewalIfOverdue: version?.blockRenewalIfOverdue ?? true,
    blockRenewalIfUnpaidFines: version?.blockRenewalIfUnpaidFines ?? true,
    blockRenewalIfReserved: version?.blockRenewalIfReserved ?? true,
    longOverdueAfterDays: version?.longOverdueAfterDays ?? 14,
    // Desk hours carry forward so publishing other changes never clears them.
    borrowOpensAt: version?.borrowOpensAt ?? null,
    borrowClosesAt: version?.borrowClosesAt ?? null,
    returnOpensAt: version?.returnOpensAt ?? null,
    returnClosesAt: version?.returnClosesAt ?? null,
    borrowGracePeriodMinutes: version?.borrowGracePeriodMinutes ?? 0,
    returnGracePeriodMinutes: version?.returnGracePeriodMinutes ?? 0,
    changeReason: '',
    materialRules: version?.materialRules ?? [
      { materialType: 'Book', isBorrowable: true },
      { materialType: 'Thesis/Manuscript', isBorrowable: false },
    ],
  }
}

function limitLabel(value: number | null | undefined) {
  return value == null ? 'Unlimited' : String(value)
}

function facultyExtensionLabel(value: number | null | undefined) {
  return value == null ? 'Same as students' : String(value)
}

function formatDays(n: number) {
  return `${n} ${n === 1 ? 'day' : 'days'}`
}

function PolicySummary({ policy }: { policy: BorrowingPolicyVersion }) {
  const facultyExt = policy.facultyRenewalExtensionDays ?? policy.renewalExtensionDays
  const facultyRenewalsLabel = `${limitLabel(policy.facultyMaxRenewals)} × ${formatDays(facultyExt)}`
  return (
    <div className="grid gap-3 text-sm text-slate-800 sm:grid-cols-2 xl:grid-cols-4 dark:text-slate-100">
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Student books</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.studentMaxActiveBooks}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Faculty books</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{limitLabel(policy.facultyMaxActiveBooks)}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Loan period</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.borrowingDays} operating {policy.borrowingDays === 1 ? 'day' : 'days'} @ {policy.dueCutoffLabel}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Reservations / Waitlist</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">Student {policy.studentMaxActiveReservations} · Faculty {limitLabel(policy.facultyMaxActiveReservations)}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Student renewals</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.maxRenewals} × {formatDays(policy.renewalExtensionDays)}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Faculty renewals</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{facultyRenewalsLabel}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Long overdue</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.longOverdueAfterDays ?? 'Disabled'}</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Grace periods</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">Borrow {policy.borrowGracePeriodMinutes ?? 0}m · Return {policy.returnGracePeriodMinutes ?? 0}m</p></div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/60 dark:bg-slate-800/40"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Materials</p><p className="mt-1 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.materialRules.map((rule) => `${rule.materialType}: ${rule.isBorrowable ? 'borrowable' : 'denied'}`).join(' · ')}</p></div>
    </div>
  )
}

export function AdminBorrowingPoliciesPage() {
  const [data, setData] = useState<BorrowingPolicyList | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [roleTab, setRoleTab] = useState<'Student' | 'Faculty'>('Student')
  const [draft, setDraft] = useState<PublishBorrowingPolicyInput>(() => fromVersion(null))
  const [formError, setFormError] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (showForm) dialogRef.current?.querySelector<HTMLElement>('input, textarea, button')?.focus()
  }, [showForm])

  function editDraft(next: PublishBorrowingPolicyInput) {
    setDraft(next)
    setConfirming(false)
  }

  function closeForm() {
    setShowForm(false)
    setConfirming(false)
    setFormError('')
    openerRef.current?.focus()
  }

  function onDialogKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy) closeForm()
  }

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const result = await borrowingPoliciesApi.list()
      setData(result)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Borrowing policies are unavailable.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const changes = useMemo(() => {
    const active = data?.active
    if (!active) return [] as string[]
    const rows: Array<[string, string, string]> = [
      ['Student max books', String(active.studentMaxActiveBooks), String(draft.studentMaxActiveBooks)],
      ['Faculty max books', limitLabel(active.facultyMaxActiveBooks), limitLabel(draft.facultyMaxActiveBooks)],
      ['Borrowing days', String(active.borrowingDays), String(draft.borrowingDays)],
      ['Due cutoff', formatTime12(active.dueTimeCutoff), formatTime12(draft.dueTimeCutoff)],
      ['Borrowing hours', deskHours(active.borrowOpensAt, active.borrowClosesAt), deskHours(draft.borrowOpensAt, draft.borrowClosesAt)],
      ['Returning hours', deskHours(active.returnOpensAt, active.returnClosesAt), deskHours(draft.returnOpensAt, draft.returnClosesAt)],
      ['Borrow grace period', `${active.borrowGracePeriodMinutes ?? 0} min`, `${draft.borrowGracePeriodMinutes} min`],
      ['Return grace period', `${active.returnGracePeriodMinutes ?? 0} min`, `${draft.returnGracePeriodMinutes} min`],
      ['Max renewals', String(active.maxRenewals), String(draft.maxRenewals)],
      ['Renewal extension', String(active.renewalExtensionDays), String(draft.renewalExtensionDays)],
      ['Faculty max renewals', limitLabel(active.facultyMaxRenewals), limitLabel(draft.facultyMaxRenewals)],
      ['Faculty renewal extension', facultyExtensionLabel(active.facultyRenewalExtensionDays), facultyExtensionLabel(draft.facultyRenewalExtensionDays)],
      ['Student reservations', String(active.studentMaxActiveReservations), String(draft.studentMaxActiveReservations)],
      ['Faculty reservations', limitLabel(active.facultyMaxActiveReservations), limitLabel(draft.facultyMaxActiveReservations)],
      ['Block if overdue', String(active.blockRenewalIfOverdue), String(draft.blockRenewalIfOverdue)],
      ['Block if unpaid fines', String(active.blockRenewalIfUnpaidFines), String(draft.blockRenewalIfUnpaidFines)],
      ['Block if reserved', String(active.blockRenewalIfReserved), String(draft.blockRenewalIfReserved)],
      ['Long overdue days', String(active.longOverdueAfterDays ?? 'Disabled'), String(draft.longOverdueAfterDays)],
      ['Effective on', active.effectiveOn, draft.effectiveOn],
    ]
    for (const rule of draft.materialRules) {
      const previous = active.materialRules.find((item) => item.materialType === rule.materialType)
      rows.push([rule.materialType, String(previous?.isBorrowable ?? false), String(rule.isBorrowable)])
    }
    return rows.filter(([, before, after]) => before !== after).map(([label, before, after]) => `${label}: ${before} → ${after}`)
  }, [data?.active, draft])

  function openCreate() {
    setDraft(fromVersion(data?.active ?? null))
    setRoleTab('Student')
    setConfirming(false)
    setFormError('')
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setShowForm(true)
    setNotice('')
  }

  async function publish(event: FormEvent) {
    event.preventDefault()
    if (!confirming) {
      setConfirming(true)
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const cutoff = draft.dueTimeCutoff.length === 5 ? `${draft.dueTimeCutoff}:00` : draft.dueTimeCutoff
      const created = await borrowingPoliciesApi.publish({ ...draft, dueTimeCutoff: cutoff })
      setNotice(`${created.displayName} published and is ${created.status}.`)
      closeForm()
      await load()
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The policy could not be published.')
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Circulation settings"
        title="Borrowing policies"
        description="Manage loan quotas, due-time cutoffs, renewal rules, and waitlist caps across students and faculty."
        action={(
          <div className="flex flex-wrap gap-2">
            <RefreshButton onRefresh={() => load()} variant="secondary" disabled={busy} />
            <Button disabled={busy || !data} onClick={openCreate}><Plus size={16} />Create new version</Button>
          </div>
        )}
      />
      {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}
      {notice ? <NoticeBanner tone="success">{notice}</NoticeBanner> : null}

      {!data && busy ? <p role="status" className="py-6 text-sm text-slate-600 dark:text-slate-300">Loading borrowing policies…</p> : null}
      {data ? <>
      <SectionCard className="p-5">
        <div className="mb-4 flex items-center gap-2"><Shield size={18} className="text-[#0b5ea2] dark:text-sky-300" /><h2 className="font-bold text-slate-900 dark:text-slate-100">Active policy</h2>{data?.active ? <StatusBadge status={data.active.status} /> : null}</div>
        {data?.active ? (
          <>
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{data.active.displayName} · Effective {data.active.effectiveOn} · {data.active.changeReason}</p>
            <PolicySummary policy={data.active} />
          </>
        ) : <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No active policy is configured.</p>}
      </SectionCard>

      <SectionCard className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200/80 bg-slate-50/70 p-5 dark:border-slate-700/60 dark:bg-slate-800/40"><CalendarClock size={18} className="text-[#0b5ea2] dark:text-sky-300" /><h2 className="font-bold text-slate-900 dark:text-slate-100">Scheduled versions</h2></div>
        <div className="divide-y divide-slate-200/70 dark:divide-slate-700/50">
          {data?.scheduled.length ? data.scheduled.map((policy) => (
            <div key={policy.versionId} className="p-5">
              <div className="mb-2 flex flex-wrap items-center gap-2"><strong className="text-slate-900 dark:text-slate-100">{policy.displayName}</strong><StatusBadge status={policy.status} /><span className="text-xs text-slate-500 dark:text-slate-400">Effective {policy.effectiveOn}</span></div>
              <PolicySummary policy={policy} />
            </div>
          )) : <p className="p-5 text-sm font-semibold text-slate-500 dark:text-slate-400">No scheduled versions.</p>}
        </div>
      </SectionCard>

      <SectionCard className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200/80 bg-slate-50/70 p-5 dark:border-slate-700/60 dark:bg-slate-800/40"><ScrollText size={18} className="text-[#0b5ea2] dark:text-sky-300" /><h2 className="font-bold text-slate-900 dark:text-slate-100">Version history</h2></div>
        <ResponsiveTable>
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-100/80 text-xs font-bold uppercase tracking-wider text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"><tr>{['Version', 'Status', 'Effective', 'Student limit', 'Loan days', 'Cutoff', 'Reason', 'Created'].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/50">
              {data?.history.length ? data.history.map((policy) => (
                <tr key={policy.versionId} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3.5 font-bold text-[#0b5ea2] dark:text-sky-300">{policy.displayName}</td>
                  <td className="px-4 py-3.5"><StatusBadge status={policy.status} /></td>
                  <td className="px-4 py-3.5">{policy.effectiveOn}</td>
                  <td className="px-4 py-3.5 tabular-nums">{policy.studentMaxActiveBooks}</td>
                  <td className="px-4 py-3.5 tabular-nums">{policy.borrowingDays}</td>
                  <td className="px-4 py-3.5">{policy.dueCutoffLabel}</td>
                  <td className="max-w-xs px-4 py-3.5 text-slate-600 dark:text-slate-300">{policy.changeReason}</td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">{new Date(policy.createdAt).toLocaleString()}</td>
                </tr>
              )) : <tr><td colSpan={8} className="p-12 text-center font-semibold text-slate-500">No policy versions yet.</td></tr>}
            </tbody>
          </table>
        </ResponsiveTable>
      </SectionCard>

      </> : null}
      {showForm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#132a3f]/65 p-3 backdrop-blur-xs sm:p-5">
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="policy-form-title"
            onKeyDown={onDialogKeyDown}
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-[12px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] shadow-2xl"
          >
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--sl-border)] border-t-[3px] border-t-[#0b5ea2] bg-[var(--sl-bg-subtle)]/55 px-5 py-4 sm:px-6">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#0b5ea2] dark:text-[#93c5fd]">
                  Circulation policy
                </p>
                <h2 id="policy-form-title" className="mt-0.5 font-display text-xl font-bold text-[var(--sl-text-header)]">
                  Publish new borrowing policy
                </h2>
                <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                  Published versions are permanent. Corrections require another version.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={closeForm}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text-secondary)] transition hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            <form onSubmit={publish} className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
                {/* Section 1: Schedule & Desk Hours */}
                <section className="space-y-4 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/35 p-4">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0b5ea2] dark:text-[#93c5fd]">
                      1. Effective date &amp; desk hours
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                      Desk hours are optional—leave a pair empty for no time restriction.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm font-semibold text-[var(--sl-text-header)]">
                      Effective on<RequiredMark />
                      <FieldTooltip label="Effective on help" text="Date when this policy version takes effect for new checkouts." />
                      <input
                        required
                        type="date"
                        min={todayCampusDate()}
                        value={draft.effectiveOn}
                        onChange={(event) => editDraft({ ...draft, effectiveOn: event.target.value })}
                        className={`${field} mt-1.5`}
                      />
                    </label>
                    <TimeField12
                      label="Due cutoff"
                      value={draft.dueTimeCutoff.slice(0, 5)}
                      onChange={(value) => editDraft({ ...draft, dueTimeCutoff: value || draft.dueTimeCutoff })}
                    />
                  </div>
                  <div className="grid gap-4 border-t border-[var(--sl-border)]/70 pt-4 sm:grid-cols-2">
                    <TimeField12 label="Borrowing opens" optional required={Boolean(draft.borrowClosesAt)} value={draft.borrowOpensAt ?? ''} onChange={(value) => editDraft({ ...draft, borrowOpensAt: value || null })} />
                    <TimeField12 label="Borrowing closes" optional required={Boolean(draft.borrowOpensAt)} value={draft.borrowClosesAt ?? ''} onChange={(value) => editDraft({ ...draft, borrowClosesAt: value || null })} />
                    <TimeField12 label="Returning opens" optional required={Boolean(draft.returnClosesAt)} value={draft.returnOpensAt ?? ''} onChange={(value) => editDraft({ ...draft, returnOpensAt: value || null })} />
                    <TimeField12 label="Returning closes" optional required={Boolean(draft.returnOpensAt)} value={draft.returnClosesAt ?? ''} onChange={(value) => editDraft({ ...draft, returnClosesAt: value || null })} />
                  </div>
                  {(() => {
                    const borrowErr = validateTimeRange(draft.borrowOpensAt, draft.borrowClosesAt, { label: 'Borrowing hours', allowBothBlank: true })
                    const returnErr = validateTimeRange(draft.returnOpensAt, draft.returnClosesAt, { label: 'Returning hours', allowBothBlank: true })
                    const effectiveErr = validateDateRange(draft.effectiveOn, '', { fromLabel: 'Effective date', minDate: todayCampusDate() })
                    const liveErr = borrowErr ?? returnErr ?? effectiveErr
                    return liveErr ? (
                      <p role="alert" className="rounded-[8px] border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                        {liveErr}
                      </p>
                    ) : null
                  })()}
                </section>

                {/* Section 2: Loan Duration & Grace Periods */}
                <section className="space-y-4 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/35 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0b5ea2] dark:text-[#93c5fd]">
                    2. Loan duration &amp; grace periods
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm font-semibold text-[var(--sl-text-header)]">
                      Borrowing days<RequiredMark />
                      <FieldTooltip label="Borrowing days help" text="Number of library operating days a borrower can keep a take-home book." />
                      <input required type="number" min={1} max={60} value={draft.borrowingDays} onChange={(event) => editDraft({ ...draft, borrowingDays: Number(event.target.value) })} className={`${field} mt-1.5`} />
                    </label>
                    <label className="text-sm font-semibold text-[var(--sl-text-header)]">
                      Long overdue after days<RequiredMark />
                      <FieldTooltip label="Long overdue help" text="Days past due before a loan is escalated as a long-overdue case." />
                      <input required type="number" min={1} max={365} value={draft.longOverdueAfterDays} onChange={(event) => editDraft({ ...draft, longOverdueAfterDays: Number(event.target.value) })} className={`${field} mt-1.5`} />
                    </label>
                    <label className="text-sm font-semibold text-[var(--sl-text-header)]">
                      Borrow grace period (minutes)<RequiredMark />
                      <FieldTooltip label="Borrow grace period help" text="Extra minutes allowed past the pickup window before a borrow request expires." />
                      <input required type="number" min={0} max={1440} value={draft.borrowGracePeriodMinutes} onChange={(event) => editDraft({ ...draft, borrowGracePeriodMinutes: Number(event.target.value) })} className={`${field} mt-1.5`} />
                    </label>
                    <label className="text-sm font-semibold text-[var(--sl-text-header)]">
                      Return grace period (minutes)<RequiredMark />
                      <FieldTooltip label="Return grace period help" text="Extra minutes after due cutoff before overdue fines begin accruing." />
                      <input required type="number" min={0} max={1440} value={draft.returnGracePeriodMinutes} onChange={(event) => editDraft({ ...draft, returnGracePeriodMinutes: Number(event.target.value) })} className={`${field} mt-1.5`} />
                    </label>
                  </div>
                </section>

                {/* Section 3: Borrower Quotas */}
                <section className="space-y-4 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/35 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0b5ea2] dark:text-[#93c5fd]">
                      3. Borrower limits
                    </h3>
                    <div role="tablist" aria-label="Role policy limits" className="inline-flex gap-1 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-1">
                      {(['Student', 'Faculty'] as const).map((role) => (
                        <button
                          key={role}
                          type="button"
                          role="tab"
                          aria-selected={roleTab === role}
                          onClick={() => setRoleTab(role)}
                          className={`rounded-[6px] px-3.5 py-1.5 text-xs font-semibold transition ${roleTab === role ? 'bg-[#0b5ea2] text-white shadow-xs' : 'text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-hover)]'}`}
                        >
                          {role}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {roleTab === 'Student' ? (
                      <>
                        <label className="text-sm font-semibold text-[var(--sl-text-header)]">Student max books<RequiredMark /><input required type="number" min={1} max={20} value={draft.studentMaxActiveBooks} onChange={(event) => editDraft({ ...draft, studentMaxActiveBooks: Number(event.target.value) })} className={`${field} mt-1.5`} /></label>
                        <label className="text-sm font-semibold text-[var(--sl-text-header)]">Student max reservations<RequiredMark /><input required type="number" min={1} max={20} value={draft.studentMaxActiveReservations} onChange={(event) => editDraft({ ...draft, studentMaxActiveReservations: Number(event.target.value) })} className={`${field} mt-1.5`} /></label>
                      </>
                    ) : (
                      <>
                        <label className="text-sm font-semibold text-[var(--sl-text-header)]">Faculty max books (blank = unlimited)<input type="number" min={1} max={100} value={draft.facultyMaxActiveBooks ?? ''} onChange={(event) => editDraft({ ...draft, facultyMaxActiveBooks: event.target.value === '' ? null : Number(event.target.value) })} className={`${field} mt-1.5`} /></label>
                        <label className="text-sm font-semibold text-[var(--sl-text-header)]">Faculty max reservations (blank = unlimited)<input type="number" min={1} max={100} value={draft.facultyMaxActiveReservations ?? ''} onChange={(event) => editDraft({ ...draft, facultyMaxActiveReservations: event.target.value === '' ? null : Number(event.target.value) })} className={`${field} mt-1.5`} /></label>
                        <p className="rounded-[8px] border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-slate-700 sm:col-span-2 dark:border-sky-800 dark:bg-sky-950/30 dark:text-slate-200">
                          Faculty accounts are exempt from overdue and violation fines. Warnings are still recorded.
                        </p>
                      </>
                    )}
                  </div>
                </section>

                {/* Section 4: Renewal & Material Rules */}
                <section className="space-y-3 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/35 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0b5ea2] dark:text-[#93c5fd]">
                    4. Renewal blocks &amp; borrowable materials
                  </h3>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-2.5 text-sm font-medium text-[var(--sl-text-header)]">
                      <input type="checkbox" className="h-4 w-4 accent-[#0b5ea2]" checked={draft.blockRenewalIfOverdue} onChange={(event) => editDraft({ ...draft, blockRenewalIfOverdue: event.target.checked })} />
                      Block renewal if overdue
                    </label>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-2.5 text-sm font-medium text-[var(--sl-text-header)]">
                      <input type="checkbox" className="h-4 w-4 accent-[#0b5ea2]" checked={draft.blockRenewalIfUnpaidFines} onChange={(event) => editDraft({ ...draft, blockRenewalIfUnpaidFines: event.target.checked })} />
                      Block renewal if unpaid fines
                    </label>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-2.5 text-sm font-medium text-[var(--sl-text-header)] sm:col-span-2">
                      <input type="checkbox" className="h-4 w-4 accent-[#0b5ea2]" checked={draft.blockRenewalIfReserved} onChange={(event) => editDraft({ ...draft, blockRenewalIfReserved: event.target.checked })} />
                      Block renewal if another user has an active reservation
                    </label>
                  </div>
                  <div className="grid gap-2.5 border-t border-[var(--sl-border)]/70 pt-3 sm:grid-cols-2">
                    {draft.materialRules.map((rule, index) => (
                      <label
                        key={rule.materialType}
                        className={`flex items-center gap-2.5 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-2.5 text-sm font-medium text-[var(--sl-text-header)] ${rule.materialType === 'Thesis/Manuscript' ? 'cursor-not-allowed opacity-65' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[#0b5ea2]"
                          checked={rule.isBorrowable}
                          disabled={rule.materialType === 'Thesis/Manuscript'}
                          onChange={(event) => {
                            const materialRules = [...draft.materialRules]
                            materialRules[index] = { ...rule, isBorrowable: event.target.checked }
                            editDraft({ ...draft, materialRules })
                          }}
                        />
                        {rule.materialType} borrowable
                      </label>
                    ))}
                  </div>
                </section>

                {/* Section 5: Change Reason */}
                <section className="space-y-2">
                  <label className="block text-sm font-semibold text-[var(--sl-text-header)]">
                    Change reason<RequiredMark />
                    <textarea
                      required
                      minLength={10}
                      maxLength={500}
                      value={draft.changeReason}
                      onChange={(event) => editDraft({ ...draft, changeReason: event.target.value })}
                      className={`${field} mt-1.5 h-24 py-2.5`}
                      placeholder="Explain why this policy version is being published"
                    />
                  </label>
                </section>

                {confirming ? (
                  <div className="rounded-[10px] border border-[#0b5ea2]/25 bg-[#0b5ea2]/8 p-4 text-sm font-semibold text-[var(--sl-text-header)] dark:bg-sky-950/40">
                    <p className="mb-2 text-[#0b5ea2] dark:text-sky-300">Confirm permanent publication. Changed fields:</p>
                    <ul className="list-disc space-y-1 pl-5 text-xs font-medium">{changes.length ? changes.map((item) => <li key={item}>{item}</li>) : <li>No field differences from the active policy (same values, new version).</li>}</ul>
                  </div>
                ) : null}

                {formError ? (
                  <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-red-300 bg-red-50 p-3.5 text-sm font-semibold text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                    <AlertTriangle size={18} className="mt-0.5 shrink-0" />
                    <span>{formError}</span>
                  </div>
                ) : null}
              </div>

              <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/70 px-5 py-3.5 sm:px-6">
                <Button type="button" variant="secondary" onClick={closeForm}>Cancel</Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    Boolean(validateTimeRange(draft.borrowOpensAt, draft.borrowClosesAt, { label: 'Borrowing hours', allowBothBlank: true })) ||
                    Boolean(validateTimeRange(draft.returnOpensAt, draft.returnClosesAt, { label: 'Returning hours', allowBothBlank: true })) ||
                    Boolean(validateDateRange(draft.effectiveOn, '', { fromLabel: 'Effective date', minDate: todayCampusDate() }))
                  }
                >
                  {confirming ? 'Confirm publish' : 'Review and continue'}
                </Button>
              </footer>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
