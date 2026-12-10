import { createPortal } from 'react-dom'
import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowRight, MoveRight, X } from 'lucide-react'
import { Button } from '../../components/ui'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'
import { confirmLeave, UnsavedGuard } from '../../components/UnsavedChanges'
import { enhancedCatalog } from '../catalog/enhanced-catalog-api'
import { ShelfPlacementFields, selectedCompartment } from './ShelfPlacementFields'
import { useManagedShelves } from './useManagedShelves'
import type { PlacementValue } from './types'

export type MovableCopy = { id: number; accession: string; shelfLocation: string; shelfColumn: number; shelfRow: number }

export function MoveCopiesDialog({
  kind,
  copies,
  onClose,
  onMoved,
  initialPlacement,
}: {
  kind: 'Book' | 'Research/Thesis'
  copies: MovableCopy[]
  onClose: () => void
  onMoved: () => Promise<void>
  initialPlacement?: PlacementValue
}) {
  const { shelves, error: loadError, loading, refresh } = useManagedShelves()
  const [placement, setPlacement] = useState<PlacementValue>(
    initialPlacement ?? {
      shelfLocation: copies[0]?.shelfLocation ?? '',
      shelfColumn: copies[0]?.shelfColumn ?? 1,
      shelfRow: copies[0]?.shelfRow ?? 1,
    },
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { ask, dialog } = useConfirmSave()

  const shelf = shelves.find(item => item.label === placement.shelfLocation)
  const cell = selectedCompartment(shelves, placement)
  const returning = copies.filter(
    copy =>
      copy.shelfLocation === placement.shelfLocation &&
      copy.shelfColumn === placement.shelfColumn &&
      copy.shelfRow === placement.shelfRow,
  ).length
  const allAlreadyHere = copies.length > 0 && returning === copies.length
  const enough = Boolean(cell && cell.capacity !== null && cell.remaining !== null && cell.remaining + returning >= copies.length)

  async function save() {
    if (saving || !enough || !shelf) return
    setSaving(true)
    setError('')
    try {
      await enhancedCatalog.moveCopies({
        kind,
        copyIds: copies.map(copy => copy.id),
        locationId: shelf.id,
        shelfColumn: placement.shelfColumn,
        shelfRow: placement.shelfRow,
      })
      await onMoved()
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Copies could not be moved.')
      await refresh()
    } finally {
      setSaving(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !enough || !shelf) return
    const count = copies.length === 1 ? '1 copy' : `${copies.length} copies`
    ask(`Move ${count} to ${shelf.label}, Column ${placement.shelfColumn}, Row ${placement.shelfRow}.`, () => {
      void save()
    })
  }

  const singleSource = copies.length === 1 ? copies[0] : null

  return createPortal(
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4 backdrop-blur-[1px]">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-copies-title"
        className="mx-auto my-6 w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4">
          <div>
            <h2 id="move-copies-title" className="font-display text-lg font-bold text-[var(--sl-text-header)]">
              Move copies
            </h2>
            <p className="mt-1 text-xs text-[var(--sl-text-secondary)]">
              Choose the home compartment for {copies.length} selected {copies.length === 1 ? 'copy' : 'copies'}. Borrowing status and category stay unchanged.
            </p>
          </div>
          <Button variant="ghost" disabled={saving} aria-label="Close move copies" onClick={() => confirmLeave(onClose)}>
            <X size={18} />
          </Button>
        </header>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">
              Selected {copies.length === 1 ? 'copy' : `copies (${copies.length})`}
            </p>
            <ul className="mt-2 max-h-32 space-y-1.5 overflow-y-auto text-xs">
              {copies.map(copy => (
                <li key={copy.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-2">
                  <span className="font-mono font-semibold text-[var(--sl-text-header)]">{copy.accession}</span>
                  <span className="inline-flex items-center gap-1 text-[var(--sl-text-secondary)]">
                    <span>{copy.shelfLocation || 'Unassigned'}</span>
                    {copy.shelfLocation ? (
                      <>
                        <span>· Col</span>
                        <ArrowDown size={11} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                        <span>{copy.shelfColumn}, Row</span>
                        <ArrowRight size={11} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                        <span>{copy.shelfRow}</span>
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}

          <UnsavedGuard cleanOnSubmit>
            <form onSubmit={submit} className="space-y-4">
              <ShelfPlacementFields
                shelves={shelves}
                value={placement}
                onChange={setPlacement}
                quantity={copies.length}
                disabled={saving}
                loading={loading}
                error={loadError}
                credits={copies}
              />

              {shelf ? (
                <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-3.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {singleSource && singleSource.shelfLocation ? (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-2.5 py-1 font-medium text-[var(--sl-text-secondary)]">
                          <span>From: {singleSource.shelfLocation} · Col</span>
                          <ArrowDown size={11} aria-hidden="true" />
                          <span>{singleSource.shelfColumn}, Row</span>
                          <ArrowRight size={11} aria-hidden="true" />
                          <span>{singleSource.shelfRow}</span>
                        </span>
                        <MoveRight size={15} aria-hidden="true" className="text-[var(--sl-text-muted)]" />
                      </>
                    ) : null}
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#0b5ea2]/30 bg-[#0b5ea2]/10 px-2.5 py-1 font-semibold text-[#0b5ea2] dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-200">
                      <span>To: {shelf.label} · Col</span>
                      <ArrowDown size={11} aria-hidden="true" />
                      <span>{placement.shelfColumn}, Row</span>
                      <ArrowRight size={11} aria-hidden="true" />
                      <span>{placement.shelfRow}</span>
                    </span>
                  </div>
                  {allAlreadyHere ? (
                    <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                      {copies.length === 1 ? 'This copy is' : 'All selected copies are'} already in this compartment — choose a different shelf, column, or row to relocate.
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex justify-end gap-2.5 border-t border-[var(--sl-border)] pt-4">
                <Button type="button" variant="secondary" disabled={saving} onClick={() => confirmLeave(onClose)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !enough}>
                  {saving ? 'Moving…' : `Move ${copies.length} ${copies.length === 1 ? 'copy' : 'copies'}`}
                </Button>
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
