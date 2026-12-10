import { BookX, Clock3, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { RefreshButton } from '../../components/RefreshButton'
import { RequiredMark, Button, NoticeBanner, SectionCard, StatusBadge } from '../../components/ui'
import { clearanceApi } from './clearance-api'
import type { AdminLostBookSettingsPayload, CustomSettlementOption, LostBookSettings } from './types'

const fieldClass =
  'min-h-11 w-full rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3 text-sm text-[var(--sl-text)] outline-none transition focus:border-[#0b5ea2] focus:ring-2 focus:ring-[#0b5ea2]/20'

type Draft = {
  allowReplaceCopy: boolean
  allowPayBookPrice: boolean
  requireSameTitleEdition: boolean
  replacementDeadlineDays: string
  allowSupplierQuotationFallback: boolean
  borrowerInstructions: string
  customSettlementOptions: CustomSettlementOption[]
  reason: string
}

function draftFromSettings(settings: LostBookSettings): Draft {
  return {
    allowReplaceCopy: settings.allowReplaceCopy,
    allowPayBookPrice: settings.allowPayBookPrice,
    requireSameTitleEdition: settings.requireSameTitleEdition,
    replacementDeadlineDays: settings.replacementDeadlineDays === null ? '' : String(settings.replacementDeadlineDays),
    allowSupplierQuotationFallback: settings.allowSupplierQuotationFallback,
    borrowerInstructions: settings.borrowerInstructions ?? '',
    customSettlementOptions: (settings.customSettlementOptions ?? []).map((opt) => ({ ...opt })),
    reason: '',
  }
}

function formatManilaDate(value: string | null) {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed)
}

function describeOptions(settings: Pick<LostBookSettings, 'allowReplaceCopy' | 'allowPayBookPrice' | 'customSettlementOptions'>) {
  const parts: string[] = []
  if (settings.allowReplaceCopy) parts.push('Physical copy replacement')
  if (settings.allowPayBookPrice) parts.push('Original book price')
  for (const opt of settings.customSettlementOptions ?? []) {
    if (opt.enabled) parts.push(opt.label)
  }
  if (!parts.length) return 'No settlement options enabled'
  if (parts.length === 1) return `${parts[0]} only`
  if (parts.length === 2) return `${parts[0]} or ${parts[1].toLowerCase()}`
  return parts.join(' · ')
}

export function LostBookRulesPanel() {
  const [data, setData] = useState<AdminLostBookSettingsPayload | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [newOptionLabel, setNewOptionLabel] = useState('')
  const [newOptionDescription, setNewOptionDescription] = useState('')
  const [newOptionError, setNewOptionError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const payload = await clearanceApi.lostBookSettings()
      setData(payload)
      setDraft(draftFromSettings(payload.settings))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load lost-book rules.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const settings = data?.settings ?? null

  const deadlineText = draft?.replacementDeadlineDays.trim() ?? ''
  const parsedDeadline = deadlineText === '' ? null : Number(deadlineText)
  const deadlineError =
    deadlineText !== '' && (!Number.isInteger(parsedDeadline) || (parsedDeadline ?? 0) < 1 || (parsedDeadline ?? 0) > 90)
      ? 'Enter a whole number from 1 to 90 days, or leave blank for no deadline.'
      : ''

  const hasEnabledCustom = Boolean(draft?.customSettlementOptions.some((opt) => opt.enabled))
  const optionError =
    draft && !draft.allowReplaceCopy && !draft.allowPayBookPrice && !hasEnabledCustom
      ? 'Keep at least one lost-book settlement option enabled.'
      : ''

  const instructionsLength = draft?.borrowerInstructions.trim().length ?? 0
  const instructionsError =
    instructionsLength > 1000 ? 'Borrower instructions must be 1,000 characters or fewer.' : ''

  const trimmedReason = draft?.reason.trim() ?? ''
  const isDirty = useMemo(() => {
    if (!settings || !draft) return false
    return (
      draft.allowReplaceCopy !== settings.allowReplaceCopy ||
      draft.allowPayBookPrice !== settings.allowPayBookPrice ||
      draft.requireSameTitleEdition !== settings.requireSameTitleEdition ||
      (deadlineText === '' ? null : Number(deadlineText)) !== settings.replacementDeadlineDays ||
      draft.allowSupplierQuotationFallback !== settings.allowSupplierQuotationFallback ||
      (draft.borrowerInstructions.trim() || null) !== (settings.borrowerInstructions?.trim() || null) ||
      JSON.stringify(draft.customSettlementOptions) !== JSON.stringify(settings.customSettlementOptions ?? [])
    )
  }, [deadlineText, draft, settings])

  function addCustomOption() {
    if (!draft) return
    const label = newOptionLabel.trim().replace(/\s+/g, ' ')
    const description = newOptionDescription.trim().replace(/\s+/g, ' ')
    if (label.length < 2) {
      setNewOptionError('Enter an option name (at least 2 characters).')
      return
    }
    if (draft.customSettlementOptions.length >= 10) {
      setNewOptionError('You can add up to 10 custom settlement options.')
      return
    }
    const normalized = label.toLocaleLowerCase('en-US')
    if (draft.customSettlementOptions.some((opt) => opt.label.toLocaleLowerCase('en-US') === normalized)) {
      setNewOptionError(`“${label}” is already in your settlement options.`)
      return
    }
    const baseSlug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-option'
    let id = baseSlug.slice(0, 56)
    let suffix = 2
    while (draft.customSettlementOptions.some((opt) => opt.id === id)) {
      id = `${baseSlug.slice(0, 50)}-${suffix}`
      suffix += 1
    }
    setDraft((current) =>
      current
        ? {
            ...current,
            customSettlementOptions: [
              ...current.customSettlementOptions,
              { id, label, description: description || null, enabled: true },
            ],
          }
        : current,
    )
    setNewOptionLabel('')
    setNewOptionDescription('')
    setNewOptionError('')
  }

  const reasonError = isDirty && trimmedReason.length > 0 && trimmedReason.length < 3
    ? 'Enter at least 3 characters explaining why you updated these rules.'
    : ''

  const canSave = Boolean(
    settings &&
      draft &&
      !saving &&
      isDirty &&
      !optionError &&
      !deadlineError &&
      !instructionsError &&
      trimmedReason.length >= 3 &&
      trimmedReason.length <= 1000,
  )

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!settings || !draft || !canSave) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await clearanceApi.saveLostBookSettings({
        allowReplaceCopy: draft.allowReplaceCopy,
        allowPayBookPrice: draft.allowPayBookPrice,
        requireSameTitleEdition: draft.requireSameTitleEdition,
        replacementDeadlineDays: parsedDeadline,
        allowSupplierQuotationFallback: draft.allowSupplierQuotationFallback,
        borrowerInstructions: draft.borrowerInstructions.trim() || null,
        customSettlementOptions: draft.customSettlementOptions,
        version: settings.version,
        reason: trimmedReason,
      })
      setData(updated)
      setDraft(draftFromSettings(updated.settings))
      setNotice('Lost-book rules updated. New lost-book confirmations now use these rules.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save lost-book rules.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5 text-[var(--sl-text)]">
      {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}
      {notice ? <NoticeBanner tone="success">{notice}</NoticeBanner> : null}

      <div className="grid gap-5 lg:grid-cols-12">
        <SectionCard className="p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0b5ea2]/10 text-[#0b5ea2] dark:bg-sky-500/20 dark:text-sky-300">
                <BookX size={20} aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--sl-text-header)]">
                  Current lost-book rules
                </h2>
                <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                  Applied when librarians confirm a lost-book report and shown to borrowers.
                </p>
              </div>
            </div>
            <RefreshButton onRefresh={() => load()} variant="secondary" />
          </div>

          {loading && !settings ? (
            <p className="mt-4 text-sm text-[var(--sl-text-secondary)]">Loading lost-book rules…</p>
          ) : settings ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--sl-text-secondary)]">
                    Allowed settlement
                  </span>
                  <StatusBadge status={`v${settings.version}`} />
                </div>
                <p className="mt-1 font-semibold text-[#0b5ea2] dark:text-[#93c5fd]">
                  {describeOptions(settings)}
                </p>
                <ul className="mt-2.5 space-y-1 text-xs text-[var(--sl-text-secondary)]">
                  <li>
                    Same title &amp; edition required:{' '}
                    <strong className="text-[var(--sl-text-header)]">
                      {settings.requireSameTitleEdition ? 'Yes' : 'No'}
                    </strong>
                  </li>
                  <li>
                    Replacement copy deadline:{' '}
                    <strong className="tabular-nums text-[var(--sl-text-header)]">
                      {settings.replacementDeadlineDays
                        ? `${settings.replacementDeadlineDays} ${settings.replacementDeadlineDays === 1 ? 'day' : 'days'}`
                        : 'No fixed deadline'}
                    </strong>
                  </li>
                  <li>
                    Supplier quotation fallback:{' '}
                    <strong className="text-[var(--sl-text-header)]">
                      {settings.allowSupplierQuotationFallback ? 'Enabled' : 'Disabled'}
                    </strong>
                  </li>
                </ul>
              </div>

              {settings.borrowerInstructions ? (
                <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-xs">
                  <p className="font-semibold text-[var(--sl-text-header)]">Instructions shown to borrowers</p>
                  <p className="mt-1 whitespace-pre-line leading-relaxed text-[var(--sl-text-secondary)]">
                    {settings.borrowerInstructions}
                  </p>
                </div>
              ) : null}

              <div className="flex items-start gap-2 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3 text-xs text-[var(--sl-text-secondary)]">
                <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#0b5ea2] dark:text-[#93c5fd]" aria-hidden="true" />
                <div>
                  <p>
                    Changes apply to newly confirmed lost-book reports only. Already-confirmed reports keep their saved settlement.
                  </p>
                  {settings.updatedAt ? (
                    <p className="mt-1 text-[var(--sl-text-muted)]">
                      Last updated {formatManilaDate(settings.updatedAt)}
                      {settings.updatedByName ? ` by ${settings.updatedByName}` : ''}.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </SectionCard>

        <SectionCard className="p-5 lg:col-span-7">
          <div className="mb-4 border-b border-[var(--sl-border)] pb-3">
            <h2 className="font-display text-lg font-bold text-[var(--sl-text-header)]">
              Update lost-book rules
            </h2>
            <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
              Choose how borrowers can settle lost books and add clear desk instructions.
            </p>
          </div>

          {draft ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <fieldset className="space-y-2.5" disabled={saving}>
                <legend className="text-xs font-bold uppercase tracking-wide text-[var(--sl-text-secondary)]">
                  Settlement options
                </legend>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#0b5ea2]"
                    checked={draft.allowReplaceCopy}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, allowReplaceCopy: event.target.checked } : current,
                      )
                    }
                  />
                  <span>
                    <span className="block font-semibold text-[var(--sl-text-header)]">
                      Allow physical copy replacement
                    </span>
                    <span className="block text-xs text-[var(--sl-text-secondary)]">
                      Borrowers may replace a lost book with a physical copy instead of paying its price.
                    </span>
                  </span>
                </label>

                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#0b5ea2]"
                    checked={draft.allowPayBookPrice}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, allowPayBookPrice: event.target.checked } : current,
                      )
                    }
                  />
                  <span>
                    <span className="block font-semibold text-[var(--sl-text-header)]">
                      Allow paying original book price
                    </span>
                    <span className="block text-xs text-[var(--sl-text-secondary)]">
                      Borrowers pay the book&apos;s listed price with no extra penalty.
                    </span>
                  </span>
                </label>

                {draft.customSettlementOptions.map((opt) => (
                  <div
                    key={opt.id}
                    className="flex min-h-11 items-start justify-between gap-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3 text-sm"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 accent-[#0b5ea2]"
                        checked={opt.enabled}
                        onChange={(event) =>
                          setDraft((current) =>
                            current
                              ? {
                                  ...current,
                                  customSettlementOptions: current.customSettlementOptions.map((item) =>
                                    item.id === opt.id ? { ...item, enabled: event.target.checked } : item,
                                  ),
                                }
                              : current,
                          )
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-[var(--sl-text-header)]">{opt.label}</span>
                        {opt.description ? (
                          <span className="block text-xs text-[var(--sl-text-secondary)]">{opt.description}</span>
                        ) : null}
                      </span>
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove settlement option ${opt.label}`}
                      onClick={() =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                customSettlementOptions: current.customSettlementOptions.filter(
                                  (item) => item.id !== opt.id,
                                ),
                              }
                            : current,
                        )
                      }
                      className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-2.5 py-1 text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                ))}

                <div className="space-y-2.5 rounded-[8px] border border-dashed border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)]/40 p-3.5">
                  <p className="text-xs font-bold text-[var(--sl-text-header)]">Add a custom settlement option</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                      Option name<RequiredMark />
                      <input aria-required="true"
                        type="text"
                        maxLength={100}
                        placeholder="e.g. Replace with approved equivalent title"
                        value={newOptionLabel}
                        onChange={(event) => {
                          setNewOptionLabel(event.target.value)
                          setNewOptionError('')
                        }}
                        className={`${fieldClass} mt-1`}
                      />
                    </label>
                    <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                      Description (optional)
                      <input
                        type="text"
                        maxLength={240}
                        placeholder="e.g. Bring a librarian-approved newer edition or related book"
                        value={newOptionDescription}
                        onChange={(event) => {
                          setNewOptionDescription(event.target.value)
                          setNewOptionError('')
                        }}
                        className={`${fieldClass} mt-1`}
                      />
                    </label>
                  </div>
                  {newOptionError ? (
                    <p role="alert" className="text-xs font-semibold text-[#b42318] dark:text-red-300">
                      {newOptionError}
                    </p>
                  ) : null}
                  <div>
                    <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={addCustomOption}>
                      <Plus size={14} aria-hidden="true" />
                      Add settlement option
                    </Button>
                  </div>
                </div>

                {optionError ? (
                  <p role="alert" className="text-xs font-semibold text-[#b42318] dark:text-red-300">
                    {optionError}
                  </p>
                ) : null}
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[8px] border border-[var(--sl-border)] p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#0b5ea2]"
                    disabled={saving}
                    checked={draft.requireSameTitleEdition}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, requireSameTitleEdition: event.target.checked } : current,
                      )
                    }
                  />
                  <span>
                    <span className="block font-semibold text-[var(--sl-text-header)]">
                      Require same title &amp; edition
                    </span>
                    <span className="block text-xs text-[var(--sl-text-secondary)]">
                      Replacement copy must match the lost title and edition.
                    </span>
                  </span>
                </label>

                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[8px] border border-[var(--sl-border)] p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#0b5ea2]"
                    disabled={saving}
                    checked={draft.allowSupplierQuotationFallback}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, allowSupplierQuotationFallback: event.target.checked } : current,
                      )
                    }
                  />
                  <span>
                    <span className="block font-semibold text-[var(--sl-text-header)]">
                      Allow supplier quotation fallback
                    </span>
                    <span className="block text-xs text-[var(--sl-text-secondary)]">
                      When a book has no saved price, allow confirming with a supplier quotation.
                    </span>
                  </span>
                </label>
              </div>

              <div>
                <label
                  htmlFor="lost-book-deadline-days"
                  className="block text-xs font-bold uppercase tracking-wide text-[var(--sl-text-secondary)]"
                >
                  Replacement copy deadline (days, optional)
                </label>
                <input
                  id="lost-book-deadline-days"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={90}
                  step={1}
                  disabled={saving}
                  value={draft.replacementDeadlineDays}
                  aria-invalid={deadlineError ? true : undefined}
                  placeholder="Leave blank for no fixed deadline (1–90 days)"
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, replacementDeadlineDays: event.target.value } : current,
                    )
                  }
                  className={`${fieldClass} mt-1.5 tabular-nums`}
                />
                {deadlineError ? (
                  <p role="alert" className="mt-1 text-xs font-semibold text-[#b42318] dark:text-red-300">
                    {deadlineError}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-[var(--sl-text-muted)]">
                    Shown as a target due date on confirmed replacement-copy cases.
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="lost-book-borrower-instructions"
                    className="block text-xs font-bold uppercase tracking-wide text-[var(--sl-text-secondary)]"
                  >
                    Borrower instructions (optional)
                  </label>
                  <span className="text-xs tabular-nums text-[var(--sl-text-muted)]">
                    {instructionsLength} / 1,000
                  </span>
                </div>
                <textarea
                  id="lost-book-borrower-instructions"
                  rows={3}
                  maxLength={1050}
                  disabled={saving}
                  value={draft.borrowerInstructions}
                  aria-invalid={instructionsError ? true : undefined}
                  placeholder="Example: Bring the replacement copy and receipt to the circulation desk before clearance day."
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, borrowerInstructions: event.target.value } : current,
                    )
                  }
                  className={`${fieldClass} mt-1.5 py-2.5`}
                />
                {instructionsError ? (
                  <p role="alert" className="mt-1 text-xs font-semibold text-[#b42318] dark:text-red-300">
                    {instructionsError}
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="lost-book-change-reason"
                  className="block text-xs font-bold uppercase tracking-wide text-[var(--sl-text-secondary)]"
                >
                  Reason for change<RequiredMark />
                </label>
                <input aria-required="true"
                  id="lost-book-change-reason"
                  type="text"
                  maxLength={1000}
                  disabled={saving}
                  value={draft.reason}
                  aria-invalid={reasonError ? true : undefined}
                  placeholder="Example: Added 14-day replacement deadline for the current semester."
                  onChange={(event) =>
                    setDraft((current) => (current ? { ...current, reason: event.target.value } : current))
                  }
                  className={`${fieldClass} mt-1.5`}
                />
                {reasonError ? (
                  <p role="alert" className="mt-1 text-xs font-semibold text-[#b42318] dark:text-red-300">
                    {reasonError}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-[var(--sl-text-muted)]">
                    Required for the audit log (at least 3 characters).
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="submit" disabled={!canSave}>
                  {saving ? 'Saving…' : 'Save lost-book rules'}
                </Button>
                {isDirty && settings ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => {
                      setDraft(draftFromSettings(settings))
                      setError('')
                      setNotice('')
                    }}
                  >
                    Reset changes
                  </Button>
                ) : null}
              </div>
            </form>
          ) : null}
        </SectionCard>
      </div>

      {data ? (
        <SectionCard className="p-4">
          <details>
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#0b5ea2] dark:text-[#93c5fd]">
              <Clock3 size={15} aria-hidden="true" />
              Recent rule changes ({data.history.length})
            </summary>
            {data.history.length ? (
              <div className="mt-3 divide-y divide-[var(--sl-border)] rounded-[8px] border border-[var(--sl-border)]">
                {data.history.map((entry) => (
                  <div key={entry.eventId} className="p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--sl-text-header)]">
                        Version {entry.version} · {describeOptions(entry.snapshot)}
                      </span>
                      <span className="tabular-nums text-[var(--sl-text-muted)]">
                        {formatManilaDate(entry.createdAt)}
                        {entry.actorName ? ` · ${entry.actorName}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--sl-text)]">{entry.reason}</p>
                    <p className="mt-0.5 text-[var(--sl-text-muted)]">
                      Same edition: {entry.snapshot.requireSameTitleEdition ? 'Yes' : 'No'} · Deadline:{' '}
                      {entry.snapshot.replacementDeadlineDays
                        ? `${entry.snapshot.replacementDeadlineDays} days`
                        : 'None'}{' '}
                      · Quotation fallback: {entry.snapshot.allowSupplierQuotationFallback ? 'On' : 'Off'}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-[var(--sl-text-secondary)]">
                No changes recorded yet. The library is using the default lost-book rules.
              </p>
            )}
          </details>
        </SectionCard>
      ) : null}
    </div>
  )
}
