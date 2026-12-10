import { Clock, Users } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { RequiredMark, Button, SectionCard } from '../../components/ui'
import { catalogInput } from '../catalog/CatalogDetailsPanel'
import { reservationApi, type ReservationSettingsView } from './reservation-api'

const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to save this setting.')

function lastChanged(by: string | null, at: string | null) {
  if (!at) return 'Default'
  return `Last changed by ${by ?? 'a librarian'} on ${new Date(at).toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
  })}`
}

function SettingCard({
  title,
  scopeBadge,
  scopeTone = 'teal',
  unitLabel,
  action,
  label,
  help,
  min = 1,
  initial,
  status,
  allowBlank = false,
  onSave,
  anchor,
}: {
  title: string
  scopeBadge: string
  scopeTone?: 'teal' | 'blue' | 'indigo'
  unitLabel: string
  action: string
  label: string
  help: string
  min?: number
  initial: string
  status: string
  allowBlank?: boolean
  onSave: (value: string) => Promise<void>
  anchor?: string
}) {
  const [value, setValue] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setValue(initial)
  }, [initial])

  // A shortcut link such as #pickup-window lands on this setting once it has loaded.
  useEffect(() => {
    if (anchor && window.location.hash === `#${anchor}`) {
      field.current?.scrollIntoView?.({ block: 'center' })
      field.current?.focus({ preventScroll: true })
    }
  }, [anchor])

  async function save() {
    setBusy(true)
    setError('')
    try {
      await onSave(value)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const isDirty = value !== initial
  const topBorder =
    scopeTone === 'indigo'
      ? 'border-t-[#4f46e5]'
      : scopeTone === 'blue'
        ? 'border-t-[#0b5ea2]'
        : 'border-t-[#0f766e]'
  const scopeClass =
    scopeTone === 'indigo'
      ? 'bg-[#4f46e5]/12 text-[#4f46e5] dark:bg-[#4f46e5]/25 dark:text-[#c7d2fe]'
      : scopeTone === 'blue'
        ? 'bg-[#0b5ea2]/12 text-[#0b5ea2] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]'
        : 'bg-[#0f766e]/12 text-[#0f766e] dark:bg-[#0f766e]/25 dark:text-[#5eead4]'

  // Keep <h2> as a direct child of SectionCard so card(heading) parentElement lookup in tests matches SectionCard
  return (
    <SectionCard className={`flex flex-col justify-between space-y-3.5 border-t-[3px] ${topBorder} p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${scopeClass}`}>
          <Clock size={12} />
          {scopeBadge}
        </span>
        {isDirty ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#fef9c3] px-2.5 py-0.5 text-[11px] font-semibold text-[#92400e] dark:bg-[#854d0e]/30 dark:text-[#fde047]">
            <span className="size-1.5 rounded-full bg-[#eab308]" />
            Unsaved change
          </span>
        ) : allowBlank && value.trim() === '' ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#dcfce7] px-2.5 py-0.5 text-[11px] font-semibold text-[#166534] dark:bg-[#166534]/30 dark:text-[#86efac]">
            <span className="size-1.5 rounded-full bg-[#16a34a]" />
            Never expires
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#dcfce7] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#166534] dark:bg-[#166534]/30 dark:text-[#86efac]">
            <span className="size-1.5 rounded-full bg-[#16a34a]" />
            Active · {value} {Number(value) === 1 ? 'day' : 'days'}
          </span>
        )}
      </div>

      <h2 className="font-display text-lg font-bold text-[var(--sl-text-header)]">{title}</h2>

      <div>
        <label htmlFor={`${id}-input`} className="block text-sm font-semibold text-[var(--sl-text-header)]" id={anchor}>
          {label}{!allowBlank ? <RequiredMark /> : null}
        </label>
        <div className="relative mt-1.5">
          <input aria-required={!allowBlank}
            id={`${id}-input`}
            ref={field}
            type="number"
            min={min}
            step={1}
            placeholder={allowBlank ? 'Leave blank for no expiry' : 'e.g. 2'}
            className={`${catalogInput} mt-0 pr-16`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${helpId} ${errorId}` : helpId}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[var(--sl-text-muted)]">
            {unitLabel}
          </span>
        </div>
        <p id={helpId} className="mt-2 text-xs leading-relaxed text-[var(--sl-text-secondary)]">
          {help}
        </p>
        <p className="mt-2 rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3 py-2 text-xs text-[var(--sl-text)]">
          {allowBlank && value.trim() === ''
            ? 'What this means: Waiting requests stay in line until a book is returned (never expire).'
            : Number(value) > 0
              ? allowBlank
                ? `What this means: A waiting request automatically cancels after ${Number(value)} ${Number(value) === 1 ? 'day' : 'days'} if no copy becomes available.`
                : `What this means: Once a reserved book is ready, the borrower has ${Number(value)} ${Number(value) === 1 ? 'day' : 'days'} to pick it up at the desk.`
              : 'Enter 1 or more days.'}
        </p>
      </div>

      {error ? (
        <p id={errorId} role="alert" className="rounded-[10px] border border-red-500/25 bg-red-500/10 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] pt-3">
        <Button disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : action}
        </Button>
        <span role="status" className="text-xs font-medium text-[var(--sl-text-muted)]">
          {status}
        </span>
      </div>
    </SectionCard>
  )
}

export function ReservationSettingsPanel({
  roleTab: controlledRole,
  onRoleTabChange,
  hideRoleTabs = false,
}: {
  roleTab?: 'Student' | 'Faculty'
  onRoleTabChange?: (role: 'Student' | 'Faculty') => void
  hideRoleTabs?: boolean
} = {}) {
  const [view, setView] = useState<ReservationSettingsView | null>(null)
  const [error, setError] = useState('')
  const [internalRole, setInternalRole] = useState<'Student' | 'Faculty'>('Student')
  const roleTab = controlledRole ?? internalRole

  function selectRole(next: 'Student' | 'Faculty') {
    setInternalRole(next)
    onRoleTabChange?.(next)
  }

  useEffect(() => {
    let live = true
    reservationApi
      .settings()
      .then((v) => {
        if (live) setView(v)
      })
      .catch((e) => {
        if (live) setError(message(e))
      })
    return () => {
      live = false
    }
  }, [])

  if (error) {
    return (
      <p role="alert" className="rounded-[10px] bg-[#b42318] p-3 text-sm font-semibold text-white">
        {error}
      </p>
    )
  }
  if (!view) return <p className="text-sm text-[var(--sl-text-secondary)]">Loading reservation settings…</p>

  const tabClass = (active: boolean, role: 'Student' | 'Faculty') =>
    `inline-flex items-center gap-1.5 rounded-[8px] px-3.5 py-2 text-sm font-semibold transition ${
      active
        ? role === 'Faculty'
          ? 'bg-[#4f46e5] text-white shadow-xs'
          : 'bg-[#0b5ea2] text-white shadow-xs'
        : 'text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-subtle)]'
    }`

  return (
    <div className="space-y-4">
      {!hideRoleTabs ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Borrower policy role"
            className="inline-flex gap-1 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-1 shadow-[var(--sl-shadow-xs)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={roleTab === 'Student'}
              className={tabClass(roleTab === 'Student', 'Student')}
              onClick={() => selectRole('Student')}
            >
              <Users size={14} />
              Student
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={roleTab === 'Faculty'}
              className={tabClass(roleTab === 'Faculty', 'Faculty')}
              onClick={() => selectRole('Faculty')}
            >
              <Users size={14} />
              Faculty
            </button>
          </div>
          <span className="text-xs text-[var(--sl-text-muted)]">
            Pickup window is shared across all borrowers; waiting-list expiry is configured per role.
          </span>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <SettingCard
          anchor="pickup-window"
          title="Pickup window"
          scopeBadge="Applies to Students & Faculty"
          scopeTone="teal"
          unitLabel="days"
          action="Save pickup window"
          label="Pickup window (days)"
          min={1}
          initial={String(view.pickupWindowDays)}
          help="How long a book marked ready is held at the desk before it is released to the next borrower."
          status={lastChanged(view.pickupWindowChangedBy, view.pickupWindowChangedAt)}
          onSave={async (value) => setView(await reservationApi.saveSettings({ pickupWindowDays: value }))}
        />
        {roleTab === 'Student' ? (
          <SettingCard
            key="student-waiting"
            title="Waiting-list limit"
            scopeBadge="Student queue expiry (time)"
            scopeTone="blue"
            unitLabel="days"
            action="Save waiting-list limit"
            label="Waiting-list limit (days)"
            min={1}
            allowBlank
            initial={view.waitingExpiryDays === null ? '' : String(view.waitingExpiryDays)}
            help="How many days a student can stay in line waiting for a borrowed book. Leave blank so waiting requests never expire."
            status={lastChanged(view.waitingExpiryChangedBy, view.waitingExpiryChangedAt)}
            onSave={async (value) => setView(await reservationApi.saveSettings({ waitingExpiryDays: value }))}
          />
        ) : (
          <SettingCard
            key="faculty-waiting"
            title="Faculty waiting-list limit"
            scopeBadge="Faculty queue expiry (time)"
            scopeTone="indigo"
            unitLabel="days"
            action="Save faculty waiting-list limit"
            label="Faculty waiting-list limit (days)"
            min={1}
            allowBlank
            initial={view.facultyWaitingExpiryDays == null ? '' : String(view.facultyWaitingExpiryDays)}
            help="How many days a faculty member can stay in line waiting for a borrowed book. Leave blank so waiting requests never expire."
            status={
              view.facultyWaitingExpiryDays == null
                ? 'Never expires (default)'
                : `${view.facultyWaitingExpiryDays} days`
            }
            onSave={async (value) => setView(await reservationApi.saveSettings({ facultyWaitingExpiryDays: value }))}
          />
        )}
      </div>
    </div>
  )
}
