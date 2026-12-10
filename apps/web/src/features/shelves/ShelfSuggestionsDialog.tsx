import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { RequiredMark, Button } from '../../components/ui'
import { categoryApi, type ShelfSuggestions } from '../categories/category-api'
import { MoveCopiesDialog } from './MoveCopiesDialog'

const field = 'mt-1.5 block min-h-[40px] w-full rounded-lg border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3 text-sm text-[var(--sl-text)] placeholder:text-[var(--sl-text-muted)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/20'

/**
 * Books that belong on a shelf: their category's shelf is this one, or their DDC number is in the
 * shelf's range. Select some and move them here; the shelf's own books are listed in call-number order.
 */
export function ShelfSuggestionsDialog({ shelfId, onClose, onChanged }: { shelfId: number; onClose: () => void; onChanged: () => Promise<void> }) {
  const [data, setData] = useState<ShelfSuggestions | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [moving, setMoving] = useState(false)
  const [range, setRange] = useState({ ddcFrom: '', ddcTo: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const load = useCallback(async () => {
    try {
      const next = await categoryApi.shelfSuggestions(shelfId)
      setData(next)
      setSelected([])
      setError('')
      setRange({ ddcFrom: next.shelf.ddcFrom ?? '', ddcTo: next.shelf.ddcTo ?? '' })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Shelf suggestions could not be loaded.')
    }
  }, [shelfId])
  useEffect(() => { void load() }, [load])

  async function saveRange(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await categoryApi.saveShelfDdcRange(shelfId, { ddcFrom: range.ddcFrom.trim(), ddcTo: range.ddcTo.trim() })
      setNotice(range.ddcFrom.trim() ? 'Dewey number range saved. Suggestions now include books in that range.' : 'Dewey number range cleared.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The DDC range could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const suggestions = data?.suggestions ?? []
  const allSelected = suggestions.length > 0 && selected.length === suggestions.length
  const toggle = (id: number) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  const chosen = suggestions.filter(item => selected.includes(item.physicalCopyId))

  return createPortal(
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4 backdrop-blur-[1px]">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="shelf-suggestions-title"
        className="mx-auto my-6 w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4">
          <div>
            <h2 id="shelf-suggestions-title" className="font-display text-lg font-bold text-[var(--sl-text-header)]">
              {data ? `Books for ${data.shelf.name}` : 'Shelf suggestions'}
            </h2>
            <p className="mt-1 text-xs text-[var(--sl-text-secondary)]">
              Books whose category or Dewey (DDC) number belongs on this shelf, but are currently unassigned or on another shelf.
            </p>
          </div>
          <Button variant="ghost" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </Button>
        </header>

        <div className="space-y-5 p-5">
          {error ? (
            <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              {notice}
            </p>
          ) : null}

          <form onSubmit={saveRange} className="grid gap-3 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
              First DDC number{Boolean(range.ddcTo.trim()) ? <RequiredMark /> : null}
              <input aria-required={Boolean(range.ddcTo.trim())} className={field} inputMode="decimal" placeholder="e.g. 000" value={range.ddcFrom} disabled={busy} onChange={event => setRange({ ...range, ddcFrom: event.target.value })} />
            </label>
            <label className="text-xs font-semibold text-[var(--sl-text-secondary)]">
              Last DDC number{Boolean(range.ddcFrom.trim()) ? <RequiredMark /> : null}
              <input aria-required={Boolean(range.ddcFrom.trim())} className={field} inputMode="decimal" placeholder="e.g. 099.999" value={range.ddcTo} disabled={busy} onChange={event => setRange({ ...range, ddcTo: event.target.value })} />
            </label>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save DDC range'}</Button>
            <p className="text-xs text-[var(--sl-text-muted)] sm:col-span-3">
              Optional Dewey Decimal range for this shelf. Leave both blank to suggest books by category only.
            </p>
          </form>

          {!data ? (
            !error ? <p role="status" className="text-sm text-[var(--sl-text-secondary)]">Loading suggestions…</p> : null
          ) : (
            <>
              <section aria-label="Suggested books" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[var(--sl-text-header)]">Suggested books ({suggestions.length})</h3>
                  {suggestions.length ? (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--sl-text-secondary)]">
                      <input type="checkbox" aria-label="Select all suggested books" checked={allSelected} onChange={() => setSelected(allSelected ? [] : suggestions.map(item => item.physicalCopyId))} />
                      Select all
                    </label>
                  ) : null}
                </div>
                {suggestions.length ? (
                  <ul className="divide-y divide-[var(--sl-border)] rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
                    {suggestions.map(item => (
                      <li key={item.physicalCopyId}>
                        <label className="flex cursor-pointer items-start gap-3 p-3.5 text-sm transition-colors hover:bg-[var(--sl-bg-hover)]">
                          <input type="checkbox" className="mt-1" aria-label={`Select ${item.title} (${item.accession})`} checked={selected.includes(item.physicalCopyId)} onChange={() => toggle(item.physicalCopyId)} />
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-[var(--sl-text-header)]">{item.title}</span>
                            <span className="mt-0.5 block text-xs text-[var(--sl-text-secondary)]">
                              {item.accession}{item.callNumber ? ` · ${item.callNumber}` : ''}{item.ddcCode ? ` · DDC ${item.ddcCode}` : ''}
                            </span>
                            <span className="mt-0.5 block text-xs text-[var(--sl-text-muted)]">
                              Now: {item.currentShelf ?? 'Unassigned'} · Why: {item.reason === 'category' ? `Category ${item.category ?? ''}`.trim() : 'DDC range'}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 text-sm text-[var(--sl-text-secondary)]">
                    Every book that belongs here is already on this shelf.
                  </p>
                )}
                {suggestions.length ? (
                  <Button disabled={!chosen.length} onClick={() => setMoving(true)}>
                    {`Move ${chosen.length} selected to ${data.shelf.name}`}
                  </Button>
                ) : null}
              </section>

              <section aria-label="On this shelf, in call-number order" className="space-y-2">
                <h3 className="text-sm font-bold text-[var(--sl-text-header)]">
                  On this shelf, in call-number order ({data.onShelf.length})
                </h3>
                {data.onShelf.length ? (
                  <ol className="max-h-72 list-decimal space-y-1.5 overflow-y-auto rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] py-3 pl-9 pr-4 text-sm">
                    {data.onShelf.map(item => (
                      <li key={item.physicalCopyId}>
                        <span className="font-semibold text-[var(--sl-text-header)]">{item.title}</span>
                        <span className="text-xs text-[var(--sl-text-secondary)]">
                          {' '}· {item.callNumber ?? item.ddcCode ?? 'No call number'} · {item.accession} · Col ↓ {item.shelfColumn}, Row → {item.shelfRow}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 text-sm text-[var(--sl-text-secondary)]">
                    No books on this shelf yet.
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      </section>
      {moving && data ? (
        <MoveCopiesDialog
          kind="Book"
          copies={chosen.map(item => ({ id: item.physicalCopyId, accession: item.accession, shelfLocation: item.currentShelf ?? '', shelfColumn: item.shelfColumn, shelfRow: item.shelfRow }))}
          initialPlacement={{ shelfLocation: data.shelf.name, shelfColumn: 1, shelfRow: 1 }}
          onClose={() => setMoving(false)}
          onMoved={async () => { setNotice(`${chosen.length === 1 ? '1 book' : `${chosen.length} books`} moved to ${data.shelf.name}.`); await load(); await onChanged() }}
        />
      ) : null}
    </div>,
    document.body,
  )
}
