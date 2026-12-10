import { useEffect, useRef, useState } from 'react'
import { Archive, ArrowUpRight, BookOpen, ClipboardList, FileText, History, Image as ImageIcon, MapPin, Upload, User } from 'lucide-react'
import { Button } from '../../components/ui'
import { confirmLeave } from '../../components/UnsavedChanges'
import { DeskDialog } from '../dashboard/DeskDialog'
import { CatalogDetailsPanel } from './CatalogDetailsPanel'
import { BookCoverThumbnail } from './BookCoverThumbnail'
import { enhancedCatalog } from './enhanced-catalog-api'
import type { CatalogItem } from './types'

const ACCEPTED_COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const MAX_COVER_BYTES = 2 * 1024 * 1024

const tabs = [
  { name: 'Overview', icon: BookOpen },
  { name: 'Copies & location', icon: MapPin },
  { name: 'Catalog details', icon: FileText },
  { name: 'Cover', icon: ImageIcon },
  { name: 'History', icon: History },
] as const
type Tab = typeof tabs[number]['name']

function availabilityTone(status: string) {
  const normalized = status.toLowerCase()
  if (normalized.includes('unavailable') || normalized.includes('lost') || normalized.includes('damaged') || normalized.includes('archived')) {
    return 'bg-red-500/15 text-red-700 ring-1 ring-red-500/25 dark:text-red-300'
  }
  if (normalized.includes('borrow') || normalized.includes('reserv') || normalized.includes('partial')) {
    return 'bg-amber-500/15 text-amber-800 ring-1 ring-amber-500/25 dark:text-amber-300'
  }
  return 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300'
}

export function CatalogTitleDetails({
  item,
  onClose,
  onCoverUpdated,
}: {
  item: CatalogItem
  onClose: () => void
  onCoverUpdated?: (titleId: number, coverImagePath: string) => void
}) {
  const [tab, setTab] = useState<Tab>('Overview')
  const [coverImagePath, setCoverImagePath] = useState<string | null>(item.coverImagePath)
  const [uploadingCover, setUploadingCover] = useState(false)
  const [coverError, setCoverError] = useState('')
  const [coverNotice, setCoverNotice] = useState('')
  const coverInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setCoverImagePath(item.coverImagePath)
    setCoverError('')
    setCoverNotice('')
  }, [item.titleId, item.coverImagePath])

  async function handleCoverSelected(file: File | null) {
    if (!file) return
    setCoverError('')
    setCoverNotice('')
    if (!ACCEPTED_COVER_TYPES.has(file.type)) {
      setCoverError('Choose a JPEG, PNG, or WebP image.')
      return
    }
    if (file.size > MAX_COVER_BYTES) {
      setCoverError('Book cover must not exceed 2 MB.')
      return
    }
    setUploadingCover(true)
    try {
      const updated = await enhancedCatalog.uploadCover(item.titleId, file)
      setCoverImagePath(updated.coverImagePath)
      setCoverNotice('Cover updated.')
      onCoverUpdated?.(item.titleId, updated.coverImagePath)
    } catch (reason) {
      setCoverError(reason instanceof Error ? reason.message : 'Cover could not be uploaded.')
    } finally {
      setUploadingCover(false)
      if (coverInputRef.current) coverInputRef.current.value = ''
    }
  }

  const inventory = `/librarian/inventory?q=${encodeURIComponent(item.title)}${item.recordType === 'Research/Thesis' ? '&resource=research' : ''}`
  const borrowingReport = `/librarian/reports?kind=circulation&q=${encodeURIComponent(item.title)}`
  const archiveHistory = `/librarian/book-archive?q=${encodeURIComponent(item.title)}`

  return (
    <DeskDialog title={item.title} size="xl" onClose={() => confirmLeave(onClose)}>
      <nav aria-label="Title detail sections" className="flex flex-wrap gap-1 border-b border-[var(--sl-border)] pb-2">
        {tabs.map(({ name, icon: Icon }) => {
          const active = tab === name
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              onClick={() => confirmLeave(() => setTab(name))}
              className={
                active
                  ? 'inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[#0b5ea2] px-3.5 py-2 text-sm font-semibold text-white shadow-[var(--sl-shadow-xs)] transition-colors'
                  : 'inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium text-[var(--sl-text-secondary)] transition-colors hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]'
              }
            >
              <Icon size={15} aria-hidden="true" className="shrink-0" />
              {name}
            </button>
          )
        })}
      </nav>

      {tab === 'Overview' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-4 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 sm:flex-row sm:items-start sm:p-5">
            <BookCoverThumbnail
              title={item.title}
              coverImagePath={coverImagePath}
              className="h-28 w-20 shrink-0 rounded-lg shadow-sm ring-1 ring-black/10 dark:ring-white/10"
            />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-[#0b5ea2]/12 px-2.5 py-0.5 text-xs font-semibold text-[#0b5ea2] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]">
                  {item.recordType === 'Book' ? 'Book' : 'Research & thesis'}
                </span>
                <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${availabilityTone(item.availability)}`}>
                  {item.availability}
                </span>
                {typeof item.totalCopies === 'number' && (
                  <span className="inline-flex items-center rounded-full border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-2.5 py-0.5 text-xs font-medium tabular-nums text-[var(--sl-text-secondary)]">
                    {item.availableCopies ?? 0} of {item.totalCopies} copies available
                  </span>
                )}
              </div>

              <p className="flex items-center gap-2 text-sm font-medium text-[var(--sl-text-header)]">
                <User size={15} aria-hidden="true" className="shrink-0 text-[var(--sl-text-muted)]" />
                <span>{item.authors.length ? item.authors.join(', ') : 'No author recorded'}</span>
              </p>

              {(item.callNumber || item.publisher) && (
                <p className="text-xs text-[var(--sl-text-secondary)]">
                  {[item.callNumber ? `Call no. ${item.callNumber}` : null, item.publisher || null].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-3.5">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">ISBN / reference</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-[var(--sl-text-header)]">
                {item.isbn || item.research?.researchCode || 'Not recorded'}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-3.5">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Publication year</dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-[var(--sl-text-header)]">
                {item.publicationYear ?? 'Not recorded'}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-3.5">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Category</dt>
              <dd className="mt-1 text-sm font-semibold text-[var(--sl-text-header)]">
                {item.categoryName || 'Not recorded'}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-3.5">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Shelf</dt>
              <dd className="mt-1 text-sm font-semibold text-[var(--sl-text-header)]">
                {item.shelfLocation || 'Not recorded'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {tab === 'Copies & location' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--sl-text-header)]">Copy inventory &amp; barcodes</p>
              <p className="text-xs text-[var(--sl-text-secondary)]">
                Review individual accession numbers, condition status, and stocktake records in Inventory.
              </p>
            </div>
            <a
              href={inventory}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--sl-text-header)] shadow-[var(--sl-shadow-xs)] transition-colors hover:bg-[var(--sl-bg-hover)]"
            >
              Open copy inventory
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
          <CatalogDetailsPanel titleId={item.titleId} editable view="copies" />
        </div>
      )}

      {tab === 'Catalog details' && (
        <CatalogDetailsPanel titleId={item.titleId} editable view="metadata" />
      )}

      {tab === 'Cover' && (
        <div className="flex flex-col gap-5 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-5 sm:flex-row sm:items-center">
          <BookCoverThumbnail
            title={item.title}
            coverImagePath={coverImagePath}
            className="h-48 w-32 shrink-0 rounded-xl shadow-md ring-1 ring-black/10 dark:ring-white/10"
          />
          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--sl-text-header)]">Cover artwork</h3>
              <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
                Upload a cover image directly for this title, or use the bulk cover tool to review replacements across your saved list.
              </p>
              <p className="mt-1 text-xs text-[var(--sl-text-muted)]">JPEG, PNG, or WebP up to 2 MB.</p>
            </div>
            {coverError ? (
              <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
                {coverError}
              </p>
            ) : null}
            {coverNotice ? (
              <p role="status" className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {coverNotice}
              </p>
            ) : null}
            <input
              ref={coverInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label="Upload cover image"
              className="hidden"
              disabled={uploadingCover}
              onChange={event => void handleCoverSelected(event.target.files?.[0] ?? null)}
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                disabled={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
              >
                <Upload size={15} aria-hidden="true" />
                {uploadingCover ? 'Uploading cover…' : 'Upload cover'}
              </Button>
              <a
                href="/librarian/catalog?tool=covers"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--sl-text-header)] shadow-[var(--sl-shadow-xs)] transition-colors hover:bg-[var(--sl-bg-hover)]"
              >
                Open bulk cover tools
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}

      {tab === 'History' && (
        <div className="space-y-3">
          <p className="text-sm text-[var(--sl-text-secondary)]">
            Open the existing source records for this title. These links keep its name as the search filter.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <a
              href={borrowingReport}
              className="group flex items-start justify-between gap-3 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 transition-colors hover:border-[#0b5ea2]/40 hover:bg-[var(--sl-bg-hover)]"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0b5ea2]/12 text-[#0b5ea2] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]">
                  <ClipboardList size={18} aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--sl-text-header)] group-hover:text-[#0b5ea2] dark:group-hover:text-[#93c5fd]">
                    Open borrowing report
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                    Checkout, return, and overdue circulation activity for this title.
                  </p>
                </div>
              </div>
              <ArrowUpRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--sl-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
            <a
              href={archiveHistory}
              className="group flex items-start justify-between gap-3 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4 transition-colors hover:border-[#0b5ea2]/40 hover:bg-[var(--sl-bg-hover)]"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0b5ea2]/12 text-[#0b5ea2] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]">
                  <Archive size={18} aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--sl-text-header)] group-hover:text-[#0b5ea2] dark:group-hover:text-[#93c5fd]">
                    Open archive history
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                    Archived copies, withdrawal reasons, and restore records.
                  </p>
                </div>
              </div>
              <ArrowUpRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--sl-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          </div>
        </div>
      )}
    </DeskDialog>
  )
}
