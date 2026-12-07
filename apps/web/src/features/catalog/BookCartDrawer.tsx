import { CheckCircle2, ExternalLink, ShoppingBag, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, NoticeBanner } from '../../components/ui'
import { BookCoverThumbnail } from './BookCoverThumbnail'
import { BookCartApiError, submitBorrowRequest, type BorrowRequestReceipt } from './book-cart-api'
import { useBookCart } from './book-cart-store'

interface BookCartDrawerProps {
  open: boolean
  base: string
  libraryClosed: boolean
  libraryClosedReason: string
  outstandingBalance: number
  atBorrowLimit: boolean
  bookLimit: number | null
  onClose: () => void
  onSubmitted: () => void
}

export function BookCartDrawer({
  open,
  base,
  libraryClosed,
  libraryClosedReason,
  outstandingBalance,
  atBorrowLimit,
  bookLimit,
  onClose,
  onSubmitted,
}: BookCartDrawerProps) {
  const { items, removeItem, removeItems } = useBookCart()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<BorrowRequestReceipt | null>(null)
  const requestKey = useRef('')

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, submitting, onClose])

  if (!open) return null

  const hasUnpaidFines = outstandingBalance > 0
  const submitBlocked = submitting || !items.length || libraryClosed || hasUnpaidFines || atBorrowLimit

  async function handleSubmit() {
    if (submitBlocked) return
    setSubmitting(true)
    setError('')
    setReceipt(null)
    try {
      const targetIds = items.map((item) => item.titleId)
      const copySelections: Record<number, number> = {}
      for (const item of items) {
        if (item.selectedCopyId) copySelections[item.titleId] = item.selectedCopyId
      }
      requestKey.current ||= crypto.randomUUID()
      const result = Object.keys(copySelections).length
        ? await submitBorrowRequest(targetIds, requestKey.current, copySelections)
        : await submitBorrowRequest(targetIds, requestKey.current)
      requestKey.current = ''
      removeItems(targetIds)
      setReceipt(result)
      onSubmitted()
    } catch (reason) {
      if (reason instanceof BookCartApiError) {
        setError(reason.message)
      } else {
        setError(reason instanceof Error ? reason.message : 'Unable to submit your borrow request right now.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[1px]" onClick={() => { if (!submitting) onClose() }}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Book cart"
        onClick={(event) => event.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-[var(--sl-shadow-l)]"
      >
        <header className="flex items-center justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0b5ea2]/12 text-[#0b5ea2] dark:bg-sky-400/15 dark:text-sky-300">
              <ShoppingBag size={18} aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--sl-text-header)]">
                Book cart ({items.length})
              </h2>
              <p className="text-xs text-[var(--sl-text-muted)]">Review and send your borrow request to the desk.</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close book cart"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--sl-border-strong)] text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-hover)] disabled:opacity-50"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {libraryClosed ? (
            <NoticeBanner tone="warning">
              Library is closed ({libraryClosedReason}). Submissions reopen during operating hours.
            </NoticeBanner>
          ) : null}
          {hasUnpaidFines ? (
            <NoticeBanner tone="error">
              Settle your unpaid balance of ₱{outstandingBalance.toFixed(2)} before sending a borrow request.
            </NoticeBanner>
          ) : null}
          {atBorrowLimit ? (
            <NoticeBanner tone="warning">
              You have reached your active limit of {bookLimit} books/requests. Return a book or cancel an existing request first.
            </NoticeBanner>
          ) : null}
          {error ? <NoticeBanner tone="error">{error}</NoticeBanner> : null}
          {receipt ? (
            <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-100">
              <p className="flex items-center gap-2 font-bold">
                <CheckCircle2 size={17} aria-hidden="true" /> Borrow request sent to desk
              </p>
              <p className="mt-1 text-xs">{receipt.instructions}</p>
            </div>
          ) : null}

          {items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--sl-border-strong)] p-6 text-center">
              <ShoppingBag size={28} aria-hidden="true" className="mx-auto mb-2 text-[var(--sl-text-muted)]" />
              <p className="text-sm font-semibold text-[var(--sl-text-header)]">Your book cart is empty</p>
              <p className="mt-1 text-xs text-[var(--sl-text-muted)]">
                Select &ldquo;Borrow book&rdquo; on any available title in the catalog to add it here.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {items.map((item) => (
                <li
                  key={item.titleId}
                  className="flex items-start gap-3 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg)] p-3"
                >
                  <BookCoverThumbnail
                    title={item.title}
                    coverImagePath={item.coverImagePath}
                    className="h-14 w-10 shrink-0 rounded-md"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--sl-text-header)]">{item.title}</p>
                    <p className="truncate text-xs text-[var(--sl-text-secondary)]">{item.author}</p>
                    {item.isbn ? (
                      <p className="mt-0.5 text-[11px] text-[var(--sl-text-muted)]">ISBN {item.isbn}</p>
                    ) : null}
                    {item.selectedAccessionNumber ? (
                      <p className="mt-1 inline-flex items-center rounded-full bg-[#0b5ea2]/10 px-2 py-0.5 text-[10px] font-semibold text-[#0b5ea2] dark:bg-sky-500/15 dark:text-sky-300">
                        Copy: {item.selectedAccessionNumber}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => removeItem(item.titleId)}
                    aria-label={`Remove ${item.title} from cart`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--sl-text-muted)] transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="space-y-2.5 border-t border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-5 py-4">
          <Button
            className="w-full justify-center"
            disabled={submitBlocked}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Sending request…' : `Send borrow request (${items.length})`}
          </Button>
          <div className="flex items-center justify-between gap-2 text-xs">
            <Link
              to={`${base}/cart`}
              onClick={onClose}
              className="inline-flex items-center gap-1 font-semibold text-[#0b5ea2] hover:underline dark:text-sky-300"
            >
              Open full cart page <ExternalLink size={12} aria-hidden="true" />
            </Link>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="font-semibold text-[var(--sl-text-secondary)] hover:text-[var(--sl-text-header)]"
            >
              Continue browsing
            </button>
          </div>
        </footer>
      </aside>
    </div>
  )
}
