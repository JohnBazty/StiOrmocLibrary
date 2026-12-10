import { createPortal } from 'react-dom'
import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowRight, X } from 'lucide-react'
import { RequiredMark, Button } from '../../components/ui'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'
import { UnsavedGuard, confirmLeave } from '../../components/UnsavedChanges'
import type { ManagedShelf, ShelfPayload } from './types'

const inputClass = 'mt-1.5 min-h-[40px] w-full rounded-lg border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3 py-2 text-sm text-[var(--sl-text)] placeholder:text-[var(--sl-text-muted)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/20'

const SHELF_PRESETS = [
  { label: 'Standard bookcase (3 ↓ × 5 →)', columns: 3, rows: 5 },
  { label: 'Small rack (2 ↓ × 4 →)', columns: 2, rows: 4 },
  { label: 'Wide shelf (3 ↓ × 2 →)', columns: 3, rows: 2 },
  { label: 'Single section (1 ↓ × 1 →)', columns: 1, rows: 1 },
] as const

function normalizeShelfName(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
}

export function ShelfEditor({
  shelf,
  existingShelves = [],
  saving,
  error,
  onSave,
  onCancel,
}: {
  shelf: ManagedShelf | null
  existingShelves?: Array<Pick<ManagedShelf, 'id' | 'label'>>
  saving: boolean
  error?: string
  onSave: (payload: ShelfPayload) => Promise<void>
  onCancel: () => void
}) {
  const initialOverrides = Object.fromEntries(
    (shelf?.compartments ?? [])
      .filter(cell => cell.capacity !== null && cell.capacity !== shelf?.defaultCapacity)
      .map(cell => [`${cell.column}-${cell.row}`, String(cell.capacity)]),
  )
  const [label, setLabel] = useState(shelf?.label ?? '')
  const [columns, setColumns] = useState(shelf?.columnCount ?? 1)
  const [rows, setRows] = useState(shelf?.rowCount ?? 1)
  const [capacity, setCapacity] = useState(shelf?.defaultCapacity == null ? '' : String(shelf.defaultCapacity))
  const [status, setStatus] = useState<'Active' | 'Archived'>(shelf?.status ?? 'Active')
  const [overrides, setOverrides] = useState<Record<string, string>>(initialOverrides)

  const displayColumns = Math.min(12, Math.max(1, Math.floor(columns) || 1))
  const displayRows = Math.min(12, Math.max(1, Math.floor(rows) || 1))
  const cells = Array.from({ length: displayRows * displayColumns }, (_, index) => ({
    column: (index % displayColumns) + 1,
    row: Math.floor(index / displayColumns) + 1,
  }))

  const labelValid = label.trim().length > 0
  const normalizedLabel = normalizeShelfName(label)
  const duplicateShelf = normalizedLabel
    ? existingShelves.find(item => item.id !== shelf?.id && normalizeShelfName(item.label) === normalizedLabel)
    : undefined
  const columnsValid = Number.isInteger(columns) && columns >= 1 && columns <= 12
  const rowsValid = Number.isInteger(rows) && rows >= 1 && rows <= 12
  const capacityValid = capacity.trim().length > 0 && Number.isInteger(Number(capacity)) && Number(capacity) > 0
  const overridesValid = cells.every(cell => {
    const val = overrides[`${cell.column}-${cell.row}`]
    return !val || (Number.isInteger(Number(val)) && Number(val) > 0)
  })
  const valid = labelValid && !duplicateShelf && columnsValid && rowsValid && capacityValid && overridesValid
  const total = cells.reduce((sum, cell) => sum + Number(overrides[`${cell.column}-${cell.row}`] || capacity || 0), 0)
  const hasExistingOverrides = Object.keys(initialOverrides).length > 0

  const missingHint = !labelValid
    ? 'Enter a shelf name to continue.'
    : duplicateShelf
      ? `A shelf named “${duplicateShelf.label}” already exists. Choose a different name.`
      : !capacityValid
        ? 'Enter how many copies fit in each compartment (whole number, 1 or more).'
        : !columnsValid || !rowsValid
          ? 'Columns and rows must be whole numbers between 1 and 12.'
          : !overridesValid
            ? 'Custom compartment limits must be whole numbers of 1 or more.'
            : ''

  const { ask, dialog } = useConfirmSave()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || saving) return
    const payload: ShelfPayload = {
      label: label.trim(),
      columnCount: columns,
      rowCount: rows,
      defaultCapacity: Number(capacity),
      status,
      ...(shelf ? { version: shelf.version } : {}),
      overrides: cells
        .filter(cell => overrides[`${cell.column}-${cell.row}`] && Number(overrides[`${cell.column}-${cell.row}`]) !== Number(capacity))
        .map(cell => ({ ...cell, capacity: Number(overrides[`${cell.column}-${cell.row}`]) })),
    }
    ask(`${shelf ? 'Save changes to' : 'Add'} shelf ${payload.label}.`, () => { void onSave(payload) })
  }

  return createPortal(
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4 backdrop-blur-[1px]">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="shelf-editor-title"
        className="mx-auto my-5 w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4">
          <div>
            <h2 id="shelf-editor-title" className="font-display text-lg font-bold text-[var(--sl-text-header)]">
              {shelf ? `Edit shelf: ${shelf.label}` : 'Add a new shelf'}
            </h2>
            <p className="mt-1 text-xs text-[var(--sl-text-secondary)]">
              Match the real bookshelf layout. Borrowed copies keep their home space reserved.
            </p>
          </div>
          <Button variant="ghost" disabled={saving} aria-label="Close shelf editor" onClick={() => confirmLeave(onCancel)}>
            <X size={18} />
          </Button>
        </header>

        <div className="p-5">
          {error ? (
            <p role="alert" data-tone="error" className="mb-4 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}

          <UnsavedGuard cleanOnSubmit>
            <form onSubmit={submit} className="space-y-5">
              {!shelf ? (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Quick shelf templates</p>
                  <div className="flex flex-wrap gap-2">
                    {SHELF_PRESETS.map(preset => {
                      const active = columns === preset.columns && rows === preset.rows
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={saving}
                          onClick={() => { setColumns(preset.columns); setRows(preset.rows) }}
                          className={
                            active
                              ? 'rounded-lg bg-[#0b5ea2] px-3 py-1.5 text-xs font-semibold text-white'
                              : 'rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--sl-text)] hover:bg-[var(--sl-bg-hover)]'
                          }
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                    Shelf name<RequiredMark />
                    <input
                      autoFocus
                      required
                      maxLength={100}
                      aria-invalid={Boolean(duplicateShelf)}
                      placeholder="e.g. Shelf 1A, Filipiniana, Reference"
                      className={
                        duplicateShelf
                          ? `${inputClass} border-red-500 focus:border-red-500 focus:ring-red-500/20`
                          : inputClass
                      }
                      value={label}
                      onChange={event => setLabel(event.target.value)}
                    />
                  </label>
                  {duplicateShelf ? (
                    <p role="alert" className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                      A shelf named “{duplicateShelf.label}” already exists. Choose a different name.
                    </p>
                  ) : null}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                    Copies per compartment<RequiredMark />
                    <input
                      required
                      type="number"
                      min={1}
                      step={1}
                      className={inputClass}
                      value={capacity}
                      onChange={event => setCapacity(event.target.value)}
                      placeholder="e.g. 50"
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-[var(--sl-text-muted)]">
                    How many books fit in one compartment.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      Columns<RequiredMark />
                      <ArrowDown size={13} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                    </span>
                    <input
                      required
                      type="number"
                      min={1}
                      max={12}
                      step={1}
                      className={inputClass}
                      value={columns || ''}
                      onChange={event => setColumns(Number(event.target.value))}
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-[var(--sl-text-muted)]">
                    Vertical sections going down (1–12).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      Rows<RequiredMark />
                      <ArrowRight size={13} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                    </span>
                    <input
                      required
                      type="number"
                      min={1}
                      max={12}
                      step={1}
                      className={inputClass}
                      value={rows || ''}
                      onChange={event => setRows(Number(event.target.value))}
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-[var(--sl-text-muted)]">
                    Horizontal levels going across (1–12).
                  </p>
                </div>

                {shelf ? (
                  <label className="block text-xs font-semibold text-[var(--sl-text-secondary)]">
                    Status<RequiredMark />
                    <select aria-required="true" className={inputClass} value={status} onChange={event => setStatus(event.target.value as 'Active' | 'Archived')}>
                      <option value="Active">Active</option>
                      <option value="Archived">Archived</option>
                    </select>
                  </label>
                ) : null}
              </fieldset>

              <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="inline-flex flex-wrap items-center gap-1 text-xs font-semibold text-[var(--sl-text-header)]">
                    <span>Visual shelf preview ({displayColumns} {displayColumns === 1 ? 'column' : 'columns'}</span>
                    <ArrowDown size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                    <span>× {displayRows} {displayRows === 1 ? 'row' : 'rows'}</span>
                    <ArrowRight size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                    <span>= {cells.length} {cells.length === 1 ? 'compartment' : 'compartments'})</span>
                  </p>
                  {capacity ? (
                    <p className="text-xs font-bold tabular-nums text-[#0b5ea2] dark:text-[#93c5fd]">
                      Total capacity: {total} copies
                    </p>
                  ) : null}
                </div>
                <div
                  className="mt-3 grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${displayColumns}, minmax(0, 1fr))` }}
                  aria-hidden="true"
                >
                  {cells.map(cell => (
                    <div
                      key={`preview-${cell.column}-${cell.row}`}
                      className="flex h-8 items-center justify-center gap-0.5 rounded border border-[#0b5ea2]/25 bg-[#0b5ea2]/8 text-[10px] font-semibold tabular-nums text-[#0b5ea2] dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-200"
                    >
                      C↓{cell.column}·R→{cell.row}
                    </div>
                  ))}
                </div>
              </div>

              <details open={hasExistingOverrides} className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/60 p-4">
                <summary className="cursor-pointer text-xs font-bold text-[var(--sl-text-header)]">
                  Customize individual compartment limits (optional)
                </summary>
                <p className="mt-1.5 text-xs text-[var(--sl-text-secondary)]">
                  Leave any box blank to use the usual compartment limit{capacity ? ` (${capacity} copies)` : ''}. Only fill in compartments that are larger or smaller than usual.
                </p>
                <div className="mt-3 max-w-full overflow-x-auto">
                  <div
                    className="grid gap-3"
                    style={{ gridTemplateColumns: `repeat(${displayColumns}, minmax(150px, 1fr))`, minWidth: `${displayColumns * 160}px` }}
                  >
                    {cells.map(cell => {
                      const existing = shelf?.compartments?.find(item => item.column === cell.column && item.row === cell.row)
                      const key = `${cell.column}-${cell.row}`
                      return (
                        <label key={key} className="rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-3 text-xs font-semibold text-[var(--sl-text-header)]">
                          <span className="inline-flex items-center gap-1">
                            <span>Column</span>
                            <ArrowDown size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                            <span>{cell.column}, Row</span>
                            <ArrowRight size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                            <span>{cell.row}</span>
                          </span>
                          <input
                            aria-label={`Capacity for Column ${cell.column}, Row ${cell.row}`}
                            disabled={saving}
                            type="number"
                            min={1}
                            step={1}
                            className={inputClass}
                            placeholder={capacity ? `Usual: ${capacity}` : 'Use usual limit'}
                            value={overrides[key] ?? ''}
                            onChange={event => setOverrides(current => ({ ...current, [key]: event.target.value }))}
                          />
                          <span className="mt-1 block text-[11px] font-normal text-[var(--sl-text-muted)]">
                            {existing?.used ?? 0} used{existing ? ` · ${existing.status}` : ''}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              </details>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] pt-4">
                <p className="text-xs text-[var(--sl-text-secondary)]">
                  {missingHint || 'Ready to save this shelf layout.'}
                </p>
                <div className="flex items-center gap-2.5">
                  <Button type="button" variant="secondary" disabled={saving} onClick={() => confirmLeave(onCancel)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={saving || !valid}>
                    {saving ? 'Saving…' : 'Save shelf'}
                  </Button>
                </div>
              </div>
            </form>
          </UnsavedGuard>
        </div>
        {dialog}
      </section>
    </div>,
    document.body,
  )
}
