import { useEffect, useState } from 'react'
import { RequiredMark, Button, LumoDialog } from '../../components/ui'
import { fetchBookOverview } from './book-catalog-api'
import { formatBorrowerCopyLabel } from './copy-selection'

export type BorrowableCopyOption = {
  copyId: number
  accessionNumber: string
  barcode: string
  condition: string
  conditionLabel?: string | null
  shelf: string
  deweyCode?: string | null
  availability?: string
  canBorrow?: boolean
}

function onlyAvailableCopies(copies: BorrowableCopyOption[]): BorrowableCopyOption[] {
  return copies.filter(
    (copy) => (copy.canBorrow !== undefined ? copy.canBorrow : copy.availability === undefined || copy.availability === 'Available'),
  )
}

export function ConfirmBookActionDialog({
  kind,
  title,
  titleId,
  availableCount,
  availableCopies,
  initialCopyId,
  onCancel,
  onConfirm,
}: {
  kind: 'borrow' | 'reserve'
  title: string
  titleId?: number
  availableCount?: number
  availableCopies?: BorrowableCopyOption[]
  initialCopyId?: number | null
  onCancel: () => void
  onConfirm: (selectedCopy?: BorrowableCopyOption | null) => void
}) {
  const borrow = kind === 'borrow'
  const [loadedCopies, setLoadedCopies] = useState<BorrowableCopyOption[]>(() =>
    onlyAvailableCopies(availableCopies ?? []),
  )
  const [loadingCopies, setLoadingCopies] = useState(false)

  useEffect(() => {
    if (availableCopies) {
      setLoadedCopies(onlyAvailableCopies(availableCopies))
      return
    }
    if (!borrow || !titleId || (availableCount ?? 0) <= 1) {
      setLoadedCopies([])
      return
    }
    const controller = new AbortController()
    setLoadingCopies(true)
    fetchBookOverview(titleId, controller.signal)
      .then((overview) => {
        if (controller.signal.aborted) return
        const available = (overview.copies ?? [])
          .filter((copy) => copy.canBorrow ?? copy.availability === 'Available')
          .map((copy) => ({
            copyId: copy.copyId,
            accessionNumber: copy.accessionNumber,
            barcode: copy.barcode,
            condition: copy.conditionLabel ?? copy.condition,
            conditionLabel: copy.conditionLabel ?? copy.condition,
            shelf: copy.shelf,
            deweyCode: copy.deweyCode ?? null,
            availability: copy.availability,
            canBorrow: copy.canBorrow ?? copy.availability === 'Available',
          }))
        setLoadedCopies(available)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadedCopies([])
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingCopies(false)
      })
    return () => controller.abort()
  }, [availableCopies, availableCount, borrow, titleId])

  const [selectedCopyId, setSelectedCopyId] = useState<number | null>(
    () => initialCopyId ?? onlyAvailableCopies(availableCopies ?? [])[0]?.copyId ?? null,
  )

  useEffect(() => {
    if (!loadedCopies.length) {
      setSelectedCopyId(null)
      return
    }
    setSelectedCopyId((current) => {
      if (current && loadedCopies.some((copy) => copy.copyId === current)) return current
      if (initialCopyId && loadedCopies.some((copy) => copy.copyId === initialCopyId)) return initialCopyId
      return loadedCopies[0].copyId
    })
  }, [loadedCopies, initialCopyId])

  const selectedCopy = loadedCopies.find((copy) => copy.copyId === selectedCopyId) ?? loadedCopies[0] ?? null
  const showCopyPicker = borrow && loadedCopies.length > 1

  return (
    <LumoDialog
      role="alertdialog"
      size="sm"
      title={borrow ? 'Add this book to your borrow cart?' : 'Reserve this book?'}
      onClose={onCancel}
      footer={
        <>
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            className="smartlib-button inline-flex min-h-[38px] items-center justify-center rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-4 py-2 text-sm font-semibold text-[var(--sl-text-header)] transition-colors hover:bg-[var(--sl-bg-hover)]"
          >
            Cancel
          </button>
          <Button disabled={loadingCopies} onClick={() => onConfirm(selectedCopy)}>
            {borrow ? 'Add to cart' : 'Reserve book'}
          </Button>
        </>
      }
    >
      <p className="text-sm font-semibold text-[var(--sl-text-header)]">{title}</p>
      <p className="mt-2 text-sm leading-6 text-[var(--sl-text-secondary)]">
        {borrow
          ? 'This adds the book to your cart. It is not borrowed yet. Review your cart and send it to the desk. Staff confirm the loan when you collect the copy.'
          : 'No copy can be borrowed right now. This joins the waiting list. We will notify you when a copy is ready. The pickup time starts only after staff mark that copy ready.'}
      </p>
      {borrow && loadingCopies ? (
        <p className="mt-3 text-xs font-medium text-[var(--sl-text-muted)]">Loading available copies…</p>
      ) : null}
      {showCopyPicker ? (
        <fieldset className="mt-4 space-y-2">
          <legend className="text-xs font-bold uppercase tracking-wide text-[var(--sl-text-header)]">
            Choose a copy to borrow ({loadedCopies.length} available)<RequiredMark />
          </legend>
          <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
            {loadedCopies.map((copy) => {
              const checked = copy.copyId === selectedCopy?.copyId
              const copyLabel = formatBorrowerCopyLabel(copy, loadedCopies)
              return (
                <label
                  key={copy.copyId}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-[8px] border p-2.5 text-xs transition-colors ${
                    checked
                      ? 'border-[#0b5ea2] bg-[#0b5ea2]/8 dark:border-sky-400 dark:bg-sky-500/15'
                      : 'border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/40 hover:border-[var(--sl-border-strong)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="borrow-copy-choice"
                    required
                    checked={checked}
                    onChange={() => setSelectedCopyId(copy.copyId)}
                    className="mt-0.5 h-4 w-4 accent-[#0b5ea2]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-[var(--sl-text-header)]">
                      {copyLabel.primary}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[var(--sl-text-secondary)]">
                      Condition: {copyLabel.conditionLabel} · {copy.shelf}
                      {copy.deweyCode ? ` · Dewey ${copy.deweyCode}` : ''}
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>
      ) : null}
    </LumoDialog>
  )
}
