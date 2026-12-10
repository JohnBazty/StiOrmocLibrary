import { useCallback, useEffect, useState } from 'react'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'
import { RequiredMark, Button, FieldTooltip, LumoDialog, NoticeBanner, SectionCard, StatusBadge } from '../../components/ui'
import { UnsavedGuard } from '../../components/UnsavedChanges'
import { attendanceApi, type AttendancePurposeOption, type LibraryEvent, type OperationalState } from './attendance-api'
import { RefreshButton } from '../../components/RefreshButton'

const time = (v: string | null) =>
  v
    ? new Date(v).toLocaleTimeString('en-PH', {
        timeZone: 'Asia/Manila',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
    : '—'

const dateTime = (v: string) =>
  new Date(v).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
  })

const localInput = (v: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(v))
    .replace(' ', 'T')

const empty = {
  title: '',
  kind: 'Class',
  spaceName: '',
  startsAt: '',
  endsAt: '',
  /** Seats the event takes; the remaining seats are worked out from the library capacity. */
  eventSeats: '',
  allowWalkIns: false,
  allowBorrowing: true,
  allowPrinting: true,
  version: 1,
}

export function LibraryOperationsPanel({
  manage = false,
  collapseEventForm = false,
  onChanged,
}: {
  manage?: boolean
  collapseEventForm?: boolean
  onChanged?: () => void
}) {
  const [state, setState] = useState<OperationalState | null>(null)
  const [events, setEvents] = useState<LibraryEvent[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<number | null>(null)
  const [form, setForm] = useState(empty)
  const [cancel, setCancel] = useState<LibraryEvent | null>(null)
  const [minutes, setMinutes] = useState('5')
  const [policyOpen, setPolicyOpen] = useState(false)
  const [purposesOpen, setPurposesOpen] = useState(false)
  const [purposes, setPurposes] = useState<AttendancePurposeOption[]>([])
  const [newPurposeName, setNewPurposeName] = useState('')
  const [newPurposeKind, setNewPurposeKind] = useState<'General' | 'Borrowing' | 'Printing'>('General')
  const [eventDrawerOpen, setEventDrawerOpen] = useState(!collapseEventForm)
  const { ask, dialog: confirmSave } = useConfirmSave()

  const load = useCallback(async () => {
    try {
      const [s, e, p] = await Promise.all([
        attendanceApi.state(),
        attendanceApi.events(),
        typeof attendanceApi.purposes === 'function'
          ? attendanceApi.purposes().catch(() => [] as AttendancePurposeOption[])
          : Promise.resolve([] as AttendancePurposeOption[]),
      ])
      setState(s)
      setEvents(e)
      if (p.length) setPurposes(p)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load library operations.')
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 30_000)
    return () => clearInterval(timer)
  }, [load])

  const patchForm = (patch: Partial<typeof empty>) => setForm(current => ({ ...current, ...patch }))

  useEffect(() => {
    setMinutes(String(state?.policy.preclosingMinutes ?? 5))
  }, [state?.policy.preclosingMinutes])

  const act = async (task: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await task()
      await load()
      onChanged?.()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update library operations.')
      return false
    } finally {
      setBusy(false)
    }
  }

  const librarySeats = state ? (state.baseCapacity ?? state.capacity) : null
  const usedSeats = Number(form.eventSeats)
  const remainingSeats = librarySeats !== null && form.eventSeats !== '' && Number.isFinite(usedSeats) ? Math.max(0, librarySeats - usedSeats) : null
  const save = async () => {
    const ok = await act(() =>
      attendanceApi.saveEvent(edit, {
        ...form,
        capacity: remainingSeats ?? 0,
        startsAt: `${form.startsAt}:00+08:00`,
        endsAt: `${form.endsAt}:00+08:00`,
      }),
    )
    if (ok) {
      setForm(empty)
      setEdit(null)
    }
  }

  const beginEdit = (e: LibraryEvent) => {
    setEdit(e.event_id)
    setEventDrawerOpen(true)
    setForm({
      title: e.title,
      kind: e.event_kind,
      spaceName: e.space_name,
      startsAt: localInput(e.starts_at),
      endsAt: localInput(e.ends_at),
      eventSeats: String(Math.max(0, (librarySeats ?? e.seat_capacity) - e.seat_capacity)),
      allowWalkIns: e.allow_walk_ins,
      allowBorrowing: e.allow_borrowing,
      allowPrinting: e.allow_printing,
      version: e.row_version,
    })
  }

  const eventFormContent = (
    <>
      <h3 className="font-display text-sm font-semibold text-[var(--sl-text-header)]">
        {edit ? 'Edit event' : 'Schedule class, meeting or seminar'}
      </h3>
      <UnsavedGuard className="contents" cleanOnSubmit>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={e => {
            e.preventDefault()
            ask(`${edit ? 'Save changes to' : 'Schedule'} ${form.title}.`, () => {
              void save()
            })
          }}
        >
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Event title<RequiredMark />
            <FieldTooltip label="Event title help" text="Name of the class, meeting, or seminar shown on the library schedule." />
            <input
              className="sl-input mt-1"
              value={form.title}
              required
              maxLength={150}
              onChange={e => patchForm({ title: e.target.value })}
            />
          </label>
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Event type<RequiredMark />
            <FieldTooltip label="Event type help" text="Categorize the booking as a Class, Meeting, or Seminar." />
            <select aria-required="true"
              className="sl-input mt-1"
              value={form.kind}
              onChange={e => patchForm({ kind: e.target.value })}
            >
              {['Class', 'Meeting', 'Seminar'].map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Affected space<RequiredMark />
            <FieldTooltip label="Affected space help" text="Library area reserved for this event, such as the Main reading area or AVR." />
            <input
              className="sl-input mt-1"
              value={form.spaceName}
              required
              maxLength={150}
              placeholder="Example: Main reading area"
              onChange={e => patchForm({ spaceName: e.target.value })}
            />
          </label>
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Seats this event uses<RequiredMark />
            <FieldTooltip label="Seats used help" text="Seats reserved by the event. Remaining seats for walk-ins are calculated automatically." />
            <input
              className="sl-input mt-1"
              type="number"
              required
              min="0"
              max={librarySeats ?? 5000}
              value={form.eventSeats}
              onChange={e => patchForm({ eventSeats: e.target.value })}
            />
            {remainingSeats !== null && form.eventSeats !== '' ? (
              <span role="status" className="mt-1 block font-normal text-[var(--sl-text)]">
                {`${remainingSeats} of ${librarySeats} library seats remain for regular visitors while it runs.`}
              </span>
            ) : null}
          </label>
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Starts at (Manila)<RequiredMark />
            <input
              className="sl-input mt-1"
              type="datetime-local"
              required
              min={!edit ? localInput(new Date().toISOString()) : undefined}
              value={form.startsAt}
              onChange={e => patchForm({ startsAt: e.target.value })}
            />
          </label>
          <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
            Ends at (Manila)<RequiredMark />
            <input
              className="sl-input mt-1"
              type="datetime-local"
              required
              min={form.startsAt || (!edit ? localInput(new Date().toISOString()) : undefined)}
              value={form.endsAt}
              onChange={e => patchForm({ endsAt: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap gap-4 sm:col-span-2">
            {(['allowWalkIns', 'allowBorrowing', 'allowPrinting'] as const).map((key, i) => (
              <label key={key} className="flex items-center gap-2 text-xs font-medium text-[var(--sl-text)]">
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={e => patchForm({ [key]: e.target.checked })}
                />
                {['Allow walk-ins', 'Allow borrowing', 'Allow printing'][i]}
              </label>
            ))}
          </div>
          <p className="text-xs text-[var(--sl-text-muted)] sm:col-span-2">
            The remaining seats are worked out from the library capacity and apply only while the event runs. When events overlap, the lowest remaining seats and all active service restrictions apply.
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? 'Saving…' : edit ? 'Save event' : 'Schedule event'}
            </Button>
            {edit ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEdit(null)
                  setForm(empty)
                }}
                disabled={busy}
              >
                Cancel edit
              </Button>
            ) : null}
          </div>
        </form>
      </UnsavedGuard>
    </>
  )

  return (
    <SectionCard className="mb-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--sl-text-header)]">Library operations</h2>
            {state?.state ? <StatusBadge status={state.state} /> : null}
          </div>
          <p className="mt-1 text-xs font-medium text-[var(--sl-text-secondary)]">
            {state?.state ?? 'Loading…'} · {state?.current ?? '—'} seats occupied · {state?.serviceVisits ?? '—'} printing visits
          </p>
        </div>
        <RefreshButton label="Refresh operations" onRefresh={() => load()} variant="secondary" size="sm" disabled={busy} />
      </div>

      {error ? (
        <div className="mt-3">
          <NoticeBanner tone="error">{error}</NoticeBanner>
        </div>
      ) : null}

      {state ? (
        <div className="mt-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-xs text-[var(--sl-text-secondary)]">
          <p className="font-medium text-[var(--sl-text-header)]">
            Available seats: {state.available} of {state.capacity}.{' '}
            {state.cutoffAt ? (
              <>
                Entry stops and automatic checkout runs at {time(state.cutoffAt)}; closing is {time(state.closesAt)} (Manila).
              </>
            ) : (
              <>
                No operating hours today. On operating days, entry stops and automatic checkout runs{' '}
                {state.policy.preclosingMinutes} minutes before closing.
              </>
            )}
          </p>
          <p className="mt-1.5">
            Walk-ins: <strong>{state.allowWalkIns ? 'Allowed' : 'Closed'}</strong> · Borrowing:{' '}
            <strong>{state.allowBorrowing ? 'Allowed' : 'Closed'}</strong> · Printing:{' '}
            <strong>{state.allowPrinting ? 'Allowed' : 'Closed'}</strong>
          </p>
          <p className="mt-1 text-[var(--sl-text-muted)]">
            Only printing visits are excluded from occupied seats. Attendance checkout does not return borrowed books.
          </p>
        </div>
      ) : null}

      {manage && state ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setPolicyOpen(v => !v)}>
              Attendance cutoff settings
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setPurposesOpen(v => !v)}>
              {purposesOpen ? 'Hide library purposes' : 'Library purposes'}
            </Button>
            {collapseEventForm ? (
              <Button variant="secondary" size="sm" onClick={() => setEventDrawerOpen(v => !v)}>
                {eventDrawerOpen ? 'Hide event scheduler' : 'Schedule class, meeting or seminar'}
              </Button>
            ) : null}
          </div>

          {purposesOpen ? (
            <div className="mt-3 space-y-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[200px] flex-1 text-xs font-semibold text-[var(--sl-text-secondary)]">
                  Add attendance purpose<RequiredMark />
                  <input aria-required="true"
                    className="sl-input mt-1"
                    maxLength={80}
                    placeholder="Example: Group study"
                    value={newPurposeName}
                    onChange={(event) => setNewPurposeName(event.target.value)}
                  />
                </label>
                <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
                  Service type<RequiredMark />
                  <select aria-required="true"
                    className="sl-input mt-1"
                    value={newPurposeKind}
                    onChange={(event) => setNewPurposeKind(event.target.value as 'General' | 'Borrowing' | 'Printing')}
                  >
                    <option value="General">General (counts seat)</option>
                    <option value="Borrowing">Borrowing</option>
                    <option value="Printing">Printing (service-only)</option>
                  </select>
                </label>
                <Button
                  size="sm"
                  disabled={busy || !newPurposeName.trim()}
                  onClick={() =>
                    void (async () => {
                      setBusy(true)
                      setError('')
                      try {
                        const updated = await attendanceApi.savePurpose(null, {
                          name: newPurposeName.trim(),
                          serviceKind: newPurposeKind,
                          countsSeat: newPurposeKind !== 'Printing',
                          isActive: true,
                        })
                        setPurposes(updated)
                        setNewPurposeName('')
                      } catch (cause) {
                        setError(cause instanceof Error ? cause.message : 'Unable to save attendance purpose.')
                      } finally {
                        setBusy(false)
                      }
                    })()
                  }
                >
                  Add purpose
                </Button>
              </div>
              {purposes.length ? (
                <div className="flex flex-wrap gap-2">
                  {purposes.map((purpose) => (
                    <button
                      key={purpose.purposeId}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void (async () => {
                          setBusy(true)
                          setError('')
                          try {
                            const updated = await attendanceApi.savePurpose(purpose.purposeId, {
                              name: purpose.name,
                              serviceKind: purpose.serviceKind,
                              countsSeat: purpose.countsSeat,
                              isActive: !purpose.isActive,
                            })
                            setPurposes(updated)
                          } catch (cause) {
                            setError(cause instanceof Error ? cause.message : 'Unable to update purpose.')
                          } finally {
                            setBusy(false)
                          }
                        })()
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        purpose.isActive
                          ? 'border-[#0b5ea2]/30 bg-[#0b5ea2]/10 text-[#0b5ea2] dark:border-sky-400/35 dark:bg-sky-400/15 dark:text-sky-200'
                          : 'border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text-muted)] line-through'
                      }`}
                    >
                      {purpose.name} · {purpose.isActive ? 'Active' : 'Inactive'}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {policyOpen ? (
            <UnsavedGuard className="contents" cleanOnSubmit>
              <form
                className="mt-3 flex flex-wrap items-end gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5"
                onSubmit={e => {
                  e.preventDefault()
                  ask(`Save the attendance cutoff at ${minutes} minutes before closing.`, () => {
                    void act(() =>
                      attendanceApi.updatePolicy({
                        servicePurposes: ['Printing'],
                        preclosingMinutes: Number(minutes),
                        version: state.policy.version,
                      }),
                    )
                  })
                }}
              >
                <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
                  Minutes before closing<RequiredMark />
                  <input
                    className="sl-input mt-1 w-36"
                    type="number"
                    min="1"
                    max="60"
                    required
                    value={minutes}
                    onChange={e => setMinutes(e.target.value)}
                  />
                </label>
                <Button disabled={busy} size="sm" type="submit">
                  Save cutoff
                </Button>
              </form>
            </UnsavedGuard>
          ) : null}

          {eventDrawerOpen ? (
            <div className="mt-4 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4">
              {eventFormContent}
            </div>
          ) : null}
        </>
      ) : null}

      <div className="mt-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--sl-text-muted)]">
          Scheduled events ({events.length})
        </h3>
        <div className="mt-2 space-y-2.5">
          {events.length ? (
            events.map(e => (
              <div
                className="flex flex-wrap items-start justify-between gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5"
                key={e.event_id}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-[var(--sl-text-header)]">{e.title}</strong>
                    <StatusBadge status={e.lifecycle_status} />
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                    {e.event_kind} · {e.space_name}
                  </p>
                  <p className="mt-1 text-xs font-medium tabular-nums text-[var(--sl-text)]">
                    {dateTime(e.starts_at)} – {dateTime(e.ends_at)}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--sl-text-muted)]">
                    {e.seat_capacity} seats remain · Walk-ins {e.allow_walk_ins ? 'allowed' : 'closed'} · Borrowing{' '}
                    {e.allow_borrowing ? 'allowed' : 'closed'} · Printing {e.allow_printing ? 'allowed' : 'closed'}
                  </p>
                </div>
                {manage && e.lifecycle_status === 'Active' ? (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void act(() => attendanceApi.extendEvent(e.event_id, 30, e.row_version))}
                    >
                      +30m extend
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void act(() => attendanceApi.endEventEarly(e.event_id, e.row_version))}
                    >
                      End now
                    </Button>
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => beginEdit(e)}>
                      Edit event
                    </Button>
                    <Button variant="danger" size="sm" disabled={busy} onClick={() => setCancel(e)}>
                      Cancel event
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          ) : (
            <p className="text-xs text-[var(--sl-text-secondary)]">No scheduled events.</p>
          )}
        </div>
      </div>

      {cancel ? (
        <LumoDialog
          role="alertdialog"
          size="sm"
          eyebrow="Cancel scheduled event"
          title={`Cancel “${cancel.title}”?`}
          description="Its seat limit and service restrictions stop applying. The event stays in history."
          busy={busy}
          onClose={() => setCancel(null)}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setCancel(null)}>
                Keep event
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void act(() => attendanceApi.cancelEvent(cancel.event_id, cancel.row_version)).then(ok => {
                    if (ok) setCancel(null)
                  })
                }
              >
                {busy ? 'Cancelling…' : 'Yes, cancel event'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-[var(--sl-text)]">
            {cancel.space_name} · {new Date(cancel.starts_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </LumoDialog>
      ) : null}

      {confirmSave}
    </SectionCard>
  )
}
