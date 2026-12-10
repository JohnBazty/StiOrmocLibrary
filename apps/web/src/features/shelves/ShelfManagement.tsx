import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowRight, BookOpen, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Layers, Pencil, Plus, Search, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Button, SectionCard } from '../../components/ui'
import { categoryApi } from '../categories/category-api'
import { ShelfEditor } from './ShelfEditor'
import { ShelfSuggestionsDialog } from './ShelfSuggestionsDialog'
import { useManagedShelves } from './useManagedShelves'
import type { ManagedShelf, ShelfPayload } from './types'

const SHELVES_PAGE_SIZE = 5

type ShelfFilter = 'all' | 'attention' | 'archived'

function pageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, idx) => idx + 1)
  const items: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) items.push('ellipsis')
  for (let p = start; p <= end; p += 1) items.push(p)
  if (end < total - 1) items.push('ellipsis')
  items.push(total)
  return items
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

function shelfHealth(shelf: ManagedShelf): { kind: 'archived' | 'needs-setup' | 'full' | 'nearly-full' | 'ok'; label: string } {
  if (shelf.status === 'Archived') return { kind: 'archived', label: 'Archived' }
  if (!shelf.capacityConfigured) return { kind: 'needs-setup', label: 'Needs capacity' }
  const cells = shelf.compartments ?? []
  if (cells.some(c => c.status === 'Over capacity' || c.status === 'Full')) return { kind: 'full', label: 'Has full section' }
  if (cells.some(c => c.status === 'Nearly full')) return { kind: 'nearly-full', label: 'Nearly full' }
  return { kind: 'ok', label: 'Active' }
}

function healthBadgeClass(kind: ReturnType<typeof shelfHealth>['kind']) {
  if (kind === 'archived') return 'bg-slate-500/15 text-slate-600 ring-1 ring-slate-500/25 dark:text-slate-300'
  if (kind === 'full') return 'bg-red-500/15 text-red-700 ring-1 ring-red-500/25 dark:text-red-300'
  if (kind === 'needs-setup' || kind === 'nearly-full') return 'bg-amber-500/15 text-amber-800 ring-1 ring-amber-500/25 dark:text-amber-300'
  return 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300'
}

function fillBarClass(pct: number) {
  if (pct >= 100) return 'bg-red-500'
  if (pct >= 80) return 'bg-amber-500'
  return 'bg-emerald-500'
}

export function ShelfManagement({ shelves, loading = false, onRefresh }: { shelves: ManagedShelf[]; loading?: boolean; onRefresh: () => Promise<void> }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [editor, setEditor] = useState<{ shelf: ManagedShelf | null } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [suggestFor, setSuggestFor] = useState<number | null>(null)
  const [expandedIds, setExpandedIds] = useState<number[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ShelfFilter>('all')
  const [page, setPage] = useState(1)

  const summary = useMemo(() => {
    let used = 0
    let capacity = 0
    let attention = 0
    let archived = 0
    for (const shelf of shelves) {
      used += shelf.used
      if (shelf.capacityConfigured && shelf.capacity) capacity += shelf.capacity
      const health = shelfHealth(shelf).kind
      if (health === 'archived') archived += 1
      else if (health !== 'ok') attention += 1
    }
    return { used, capacity, attention, archived }
  }, [shelves])

  const filteredShelves = useMemo(() => {
    const term = query.trim().toLowerCase()
    return shelves.filter(shelf => {
      if (term && !shelf.label.toLowerCase().includes(term)) return false
      const health = shelfHealth(shelf).kind
      if (filter === 'attention') return health === 'needs-setup' || health === 'full' || health === 'nearly-full'
      if (filter === 'archived') return health === 'archived'
      return true
    })
  }, [shelves, query, filter])

  const totalPages = Math.max(1, Math.ceil(filteredShelves.length / SHELVES_PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const shouldPaginate = filteredShelves.length > SHELVES_PAGE_SIZE
  const startIndex = shouldPaginate ? (safePage - 1) * SHELVES_PAGE_SIZE : 0
  const visibleShelves = shouldPaginate ? filteredShelves.slice(startIndex, startIndex + SHELVES_PAGE_SIZE) : filteredShelves
  const rangeStart = filteredShelves.length === 0 ? 0 : startIndex + 1
  const rangeEnd = Math.min(filteredShelves.length, startIndex + visibleShelves.length)

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  // ?suggestShelf=<name> (Category -> Manage category & shelves) opens that shelf's suggestions.
  useEffect(() => {
    const requested = searchParams.get('suggestShelf')
    if (!requested || loading) return
    const index = shelves.findIndex(item => item.label === requested)
    if (index >= 0) {
      setQuery('')
      setFilter('all')
      setPage(Math.floor(index / SHELVES_PAGE_SIZE) + 1)
      setSuggestFor(shelves[index].id)
    }
    const params = new URLSearchParams(searchParams)
    params.delete('suggestShelf')
    setSearchParams(params, { replace: true })
  }, [loading, searchParams, setSearchParams, shelves])

  useEffect(() => {
    if (searchParams.get('addShelf') !== '1') return
    setError('')
    setEditor({ shelf: null })
    const params = new URLSearchParams(searchParams)
    params.delete('addShelf')
    setSearchParams(params, { replace: true })
  }, [searchParams, setSearchParams])

  useEffect(() => {
    const requested = searchParams.get('editShelf')
    if (!requested || loading) return
    const index = shelves.findIndex(item => item.id === Number(requested))
    setError('')
    if (index >= 0) {
      setQuery('')
      setFilter('all')
      setPage(Math.floor(index / SHELVES_PAGE_SIZE) + 1)
      setEditor({ shelf: shelves[index] })
    }
    const params = new URLSearchParams(searchParams)
    params.delete('editShelf')
    setSearchParams(params, { replace: true })
  }, [loading, searchParams, setSearchParams, shelves])

  async function save(payload: ShelfPayload) {
    if (!editor) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (editor.shelf) await categoryApi.updateShelf(editor.shelf.id, payload)
      else await categoryApi.addShelf(payload)
      await onRefresh()
      setEditor(null)
      setNotice(`Shelf ${payload.label} saved.`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Shelf could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  function toggleExpanded(id: number) {
    setExpandedIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]))
  }

  return (
    <SectionCard className="mb-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[var(--sl-text-header)]">Managed shelves</h2>
          <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">
            Set up your physical shelves, check how much room is left, and move books to the right spot. Borrowed copies keep their home space.
          </p>
        </div>
        <Button onClick={() => { setError(''); setEditor({ shelf: null }) }}>
          <Plus size={15} aria-hidden="true" />
          Add shelf
        </Button>
      </div>

      {notice ? (
        <div role="status" data-tone="success" className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-800 dark:text-emerald-200">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss shelf notice" className="min-h-[36px] px-2 text-xs font-semibold underline" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      ) : null}

      {shelves.length > 0 ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Total shelves</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-[var(--sl-text-header)]">{shelves.length.toLocaleString()}</p>
              <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                {shelves.length - summary.archived} active{summary.archived ? ` · ${summary.archived} archived` : ''}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Books shelved</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-[var(--sl-text-header)]">{summary.used.toLocaleString()}</p>
              <p className="mt-0.5 text-xs tabular-nums text-[var(--sl-text-secondary)]">
                {summary.capacity ? `of ${summary.capacity.toLocaleString()} total capacity` : 'Set shelf capacities to track room'}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sl-text-muted)]">Needs attention</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-[var(--sl-text-header)]">{summary.attention}</p>
              <p className="mt-0.5 text-xs text-[var(--sl-text-secondary)]">
                {summary.attention ? 'Unconfigured or nearly full shelves' : 'All shelves have room available'}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-xs">
              <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sl-text-muted)]" />
              <input
                type="search"
                aria-label="Search shelves"
                placeholder="Search shelves by name…"
                value={query}
                onChange={event => { setQuery(event.target.value); setPage(1) }}
                className="min-h-[38px] w-full rounded-lg border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] py-1.5 pl-9 pr-8 text-sm text-[var(--sl-text)] placeholder:text-[var(--sl-text-muted)] focus:border-[#0b5ea2] focus:outline-none focus:ring-2 focus:ring-[#0b5ea2]/20"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear shelf search"
                  onClick={() => { setQuery(''); setPage(1) }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--sl-text-muted)] hover:text-[var(--sl-text)]"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter shelves">
              {([
                ['all', `All (${shelves.length})`],
                ...(summary.attention > 0 ? [['attention', `Needs attention (${summary.attention})`]] : []),
                ...(summary.archived > 0 ? [['archived', `Archived (${summary.archived})`]] : []),
              ] as Array<[ShelfFilter, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => { setFilter(key); setPage(1) }}
                  className={
                    filter === key
                      ? 'min-h-[34px] rounded-lg bg-[#0b5ea2] px-3 py-1 text-xs font-semibold text-white'
                      : 'min-h-[34px] rounded-lg border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-1 text-xs font-medium text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]'
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {!loading && shelves.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] p-8 text-center">
          <Layers size={28} aria-hidden="true" className="mx-auto text-[var(--sl-text-muted)]" />
          <p className="mt-3 text-sm font-semibold text-[var(--sl-text-header)]">No shelves set up yet</p>
          <p className="mt-1 text-xs text-[var(--sl-text-secondary)]">
            Add your first physical shelf with its columns, rows, and copy limit before assigning books.
          </p>
          <div className="mt-4">
            <Button onClick={() => { setError(''); setEditor({ shelf: null }) }}>
              <Plus size={15} aria-hidden="true" />
              Add your first shelf
            </Button>
          </div>
        </div>
      ) : !loading && filteredShelves.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] p-6 text-center">
          <p className="text-sm font-semibold text-[var(--sl-text-header)]">No matching shelves</p>
          <p className="mt-1 text-xs text-[var(--sl-text-secondary)]">
            Try a different shelf name or clear your active filter.
          </p>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={() => { setQuery(''); setFilter('all'); setPage(1) }}>
              Clear filters
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {visibleShelves.map(shelf => {
            const health = shelfHealth(shelf)
            const isExpanded = expandedIds.includes(shelf.id)
            const totalCompartments = shelf.columnCount * shelf.rowCount
            const remaining = Math.max(0, shelf.remaining ?? 0)
            const pct = shelf.capacityConfigured && shelf.capacity && shelf.capacity > 0
              ? Math.min(100, Math.round((shelf.used / shelf.capacity) * 100))
              : 0

            return (
              <article key={shelf.id} className="rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/50 transition-colors hover:border-[var(--sl-border-strong)]">
                <div className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm font-bold text-[var(--sl-text-header)]">{shelf.label}</strong>
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${healthBadgeClass(health.kind)}`}>
                          {health.kind === 'ok' ? (
                            <CheckCircle2 size={12} aria-hidden="true" />
                          ) : health.kind !== 'archived' ? (
                            <AlertTriangle size={12} aria-hidden="true" />
                          ) : null}
                          {health.label}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs text-[var(--sl-text-secondary)]">
                          <span>{plural(shelf.columnCount, 'column', 'columns')}</span>
                          <ArrowDown size={12} aria-hidden="true" className="shrink-0 text-[#0b5ea2] dark:text-[#93c5fd]" />
                          <span>×</span>
                          <span>{plural(shelf.rowCount, 'row', 'rows')}</span>
                          <ArrowRight size={12} aria-hidden="true" className="shrink-0 text-[#0b5ea2] dark:text-[#93c5fd]" />
                          <span>· {plural(totalCompartments, 'compartment', 'compartments')}</span>
                        </span>
                      </div>

                      {shelf.capacityConfigured && shelf.capacity ? (
                        <div className="mt-2.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="text-[var(--sl-text)]">
                              <strong>{shelf.used.toLocaleString()}</strong> used · <strong>{remaining.toLocaleString()}</strong> free · {shelf.capacity.toLocaleString()} capacity
                            </span>
                            <span className="font-semibold text-[var(--sl-text-secondary)]">{pct}% full</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--sl-border)]">
                            <div className={`h-full rounded-full transition-all ${fillBarClass(pct)}`} style={{ width: `${Math.max(pct, shelf.used > 0 ? 2 : 0)}%` }} />
                          </div>
                        </div>
                      ) : (
                        <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                          Capacity not configured — click Edit to enter how many books fit on this shelf.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Edit shelf ${shelf.label}`}
                        onClick={() => { setError(''); setEditor({ shelf }) }}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Suggested books for ${shelf.label}`}
                        onClick={() => setSuggestFor(shelf.id)}
                      >
                        <BookOpen size={13} aria-hidden="true" />
                        Suggested books
                      </Button>
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Hide' : 'View'} layout for ${shelf.label}`}
                        onClick={() => toggleExpanded(shelf.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--sl-text-secondary)] transition-colors hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]"
                      >
                        {isExpanded ? 'Hide layout' : 'View layout'}
                        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded ? (
                  <div className="border-t border-[var(--sl-border)] bg-[var(--sl-bg-elevated)]/60 p-4">
                    <p className="mb-3 flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--sl-text-secondary)]">
                      <span>Bookshelf view —</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--sl-text-header)]">Column <ArrowDown size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" /></span>
                      <span>and</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--sl-text-header)]">Row <ArrowRight size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" /></span>
                    </p>
                    <div className="max-w-full overflow-x-auto">
                      <div
                        className="grid gap-2.5"
                        style={{
                          gridTemplateColumns: `repeat(${shelf.columnCount}, minmax(160px, 1fr))`,
                          minWidth: `${shelf.columnCount * 168}px`,
                        }}
                      >
                        {(shelf.compartments ?? []).map(cell => {
                          const cellPct = cell.capacity && cell.capacity > 0 ? Math.min(100, Math.round((cell.used / cell.capacity) * 100)) : 0
                          const cellTone = cell.status === 'Over capacity' || cell.status === 'Full'
                            ? 'border-red-500/35 bg-red-500/10 text-red-900 dark:text-red-100'
                            : cell.status === 'Nearly full'
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-950 dark:text-amber-100'
                              : 'border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)]'
                          return (
                            <div key={`${cell.column}-${cell.row}`} className={`rounded-lg border p-3 text-xs ${cellTone}`}>
                              <div className="flex items-center justify-between gap-2">
                                <p className="inline-flex items-center gap-1 font-bold">
                                  <span>Col</span>
                                  <ArrowDown size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                                  <span>{cell.column}, Row</span>
                                  <ArrowRight size={12} aria-hidden="true" className="text-[#0b5ea2] dark:text-[#93c5fd]" />
                                  <span>{cell.row}</span>
                                </p>
                                <span className="font-semibold opacity-80">{cell.status}</span>
                              </div>
                              <p className="mt-1.5 tabular-nums">
                                <strong>{cell.used.toLocaleString()}</strong> used · {cell.remaining === null ? 'Unset' : `${Math.max(0, cell.remaining).toLocaleString()} free`}
                              </p>
                              <p className="mt-0.5 tabular-nums opacity-75">
                                Limit: {cell.capacity?.toLocaleString() ?? 'Unset'} copies
                              </p>
                              {cell.capacity ? (
                                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                                  <div className={`h-full rounded-full ${fillBarClass(cellPct)}`} style={{ width: `${Math.max(cellPct, cell.used > 0 ? 3 : 0)}%` }} />
                                </div>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      )}

      {shouldPaginate ? (
        <div className="mt-4 flex flex-col gap-2.5 rounded-xl border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-2.5">
          <span className="tabular-nums text-[var(--sl-text-secondary)]">
            Showing <strong className="font-semibold text-[var(--sl-text-header)]">{rangeStart}–{rangeEnd}</strong> of{' '}
            <strong className="font-semibold text-[var(--sl-text-header)]">{filteredShelves.length}</strong>
          </span>
          <nav aria-label="Managed shelves pagination" className="flex flex-wrap items-center gap-1.5 sm:gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage(p => Math.max(1, Math.min(p, totalPages) - 1))}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-1 font-semibold text-[var(--sl-text)] transition hover:bg-[var(--sl-bg-hover)] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[34px] sm:px-2.5"
            >
              <ChevronLeft size={14} aria-hidden="true" />
              Previous
            </button>
            {pageNumbers(safePage, totalPages).map((entry, idx) =>
              entry === 'ellipsis' ? (
                <span key={`ellipsis-${idx}`} className="px-1.5 text-[var(--sl-text-muted)]" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  aria-current={entry === safePage ? 'page' : undefined}
                  onClick={() => setPage(entry)}
                  className={
                    entry === safePage
                      ? 'inline-flex min-h-[44px] min-w-[40px] items-center justify-center rounded-[6px] bg-[#0b5ea2] px-2 font-semibold tabular-nums text-white sm:min-h-[34px] sm:min-w-[34px]'
                      : 'inline-flex min-h-[44px] min-w-[40px] items-center justify-center rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-2 font-medium tabular-nums text-[var(--sl-text)] transition hover:bg-[var(--sl-bg-hover)] sm:min-h-[34px] sm:min-w-[34px]'
                  }
                >
                  {entry}
                </button>
              ),
            )}
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, Math.min(p, totalPages) + 1))}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-3 py-1 font-semibold text-[var(--sl-text)] transition hover:bg-[var(--sl-bg-hover)] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[34px] sm:px-2.5"
            >
              Next
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </nav>
        </div>
      ) : null}

      {editor ? <ShelfEditor shelf={editor.shelf} existingShelves={shelves} saving={saving} error={error} onSave={save} onCancel={() => setEditor(null)} /> : null}
      {suggestFor !== null ? <ShelfSuggestionsDialog shelfId={suggestFor} onClose={() => setSuggestFor(null)} onChanged={onRefresh} /> : null}
    </SectionCard>
  )
}

export function ShelfManagementPage() {
  const { shelves, error, loading, refresh } = useManagedShelves(true)
  return (
    <>
      {error ? <p role="alert" className="mb-4 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm font-medium text-red-700 dark:text-red-300">{error}</p> : null}
      {loading ? <p className="mb-3 text-sm text-[var(--sl-text-secondary)]">Loading shelves…</p> : null}
      <ShelfManagement shelves={shelves} loading={loading} onRefresh={refresh} />
    </>
  )
}
