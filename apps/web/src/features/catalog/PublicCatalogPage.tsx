import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { BookOpenText, Check, Clipboard, Search, SlidersHorizontal, X } from 'lucide-react'
import { Button, NoticeBanner, SectionCard, StatusBadge } from '../../components/ui'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { getCurrentClaims } from '../auth/auth-storage'
import { resumeDeviceSession } from '../auth/auth-api'
import { BookAvailabilityInfo } from './BookAvailabilityInfo'
import { CatalogCover } from './CatalogCover'
import { PublicCatalogWelcome } from './PublicCatalogWelcome'
import { enhancedCatalog, type CatalogRecord, type Options } from './enhanced-catalog-api'
import { CatalogDetailsPanel, catalogInput } from './CatalogDetailsPanel'
import { buildApaResearchReference } from './research-citation'

type Props = {
  embedded?: boolean
  restoreDevice?: boolean
  suppressAnchorScroll?: boolean
  refreshKey?: number
  onViewBook?: (id: number) => void
  renderBookAction?: (book: CatalogRecord) => ReactNode
}

const COLLECTION_TABS = [
  { value: '', label: 'All' },
  { value: 'Book', label: 'Books' },
  { value: 'Research/Thesis', label: 'Research & thesis' },
] as const

function researchStatusTone(status?: string | null): 'success' | 'warning' | 'error' | 'info' {
  if (status === 'Available') return 'success'
  if (status === 'Reserved') return 'warning'
  if (status === 'Unavailable') return 'error'
  return 'info'
}

export function PublicCatalogPage({
  embedded = false,
  restoreDevice = false,
  suppressAnchorScroll = false,
  refreshKey = 0,
  onViewBook,
  renderBookAction,
}: Props) {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const [options, setOptions] = useState<Options | null>(null)
  const [items, setItems] = useState<CatalogRecord[]>([])
  const [total, setTotal] = useState(0)
  const [detail, setDetail] = useState<CatalogRecord | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [guideVisible, setGuideVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const lastScrolledAnchor = useRef('')
  const [, setDeviceRevision] = useState(0)

  useEffect(() => {
    if (!restoreDevice) return
    let active = true
    const resume = () => {
      if (document.visibilityState === 'hidden' || getCurrentClaims()) return
      void resumeDeviceSession()
        .then((identity) => {
          if (active && identity) setDeviceRevision((value) => value + 1)
        })
        .catch(() => {})
    }
    resume()
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active = false
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [restoreDevice])

  useEffect(() => {
    if (embedded || suppressAnchorScroll) return
    if (!['#home', '#catalog', '#categories'].includes(location.hash)) {
      lastScrolledAnchor.current = ''
      return
    }
    if (!loading && lastScrolledAnchor.current !== location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: 'start' })
      lastScrolledAnchor.current = location.hash
    }
  }, [embedded, suppressAnchorScroll, location.hash, loading])

  const claims = getCurrentClaims()
  const page = Number(params.get('page') || 1)
  const selectedKind = params.get('kind') ?? ''
  const isResearchOnly = selectedKind === 'Research/Thesis'
  const showApaGuideControl = selectedKind !== 'Book'
  const heading =
    selectedKind === 'Book'
      ? 'All Books'
      : isResearchOnly
        ? 'All Research & Theses'
        : 'All Books & Research'
  const subtitle = isResearchOnly
    ? 'In-library reference only. Select any paper to read its abstract and generate an APA citation.'
    : 'Browse our complete collection of books, theses, and capstone papers.'

  useEffect(() => {
    let active = true
    enhancedCatalog
      .options()
      .then((o) => {
        if (active) setOptions(o)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [])

  const query = params.toString()
  useEffect(() => {
    let active = true
    let running = false
    const filters = new URLSearchParams(query)
    filters.delete('titleId')
    filters.delete('request')
    setLoading(true)
    setError('')
    const load = async () => {
      if (running) return
      running = true
      try {
        const result = await enhancedCatalog.search(filters)
        if (active) {
          setItems(result.items)
          setTotal(result.pagination.total)
          setError('')
        }
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'Catalog could not be refreshed.')
        }
      } finally {
        running = false
        if (active) setLoading(false)
      }
    }
    void load()
    const refresh = () => {
      if (!document.hidden) void load()
    }
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [query, refreshKey])

  const change = (field: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(field, value)
    else next.delete(field)
    if (field !== 'page') next.delete('page')
    setParams(next)
  }

  async function open(id: number) {
    const entry = items.find((book) => Number(book.id) === id)
    if (onViewBook && entry?.kind === 'Book' && Number(entry.copyCount) > 0) {
      onViewBook(id)
      return
    }
    setError('')
    try {
      setDetail(await enhancedCatalog.detail(id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load this title.')
    }
  }

  const detailId = detail?.id
  useEffect(() => {
    setCopied(false)
    setCopyError('')
  }, [detailId])

  useEffect(() => {
    if (!detailId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDetail(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [detailId])

  useEffect(() => {
    if (!detailId) return
    let active = true
    let running = false
    const refresh = async () => {
      if (document.hidden || running) return
      running = true
      try {
        const value = await enhancedCatalog.detail(detailId)
        if (active) setDetail(value)
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'Book details could not be refreshed.')
        }
      } finally {
        running = false
      }
    }
    const changed = () => {
      void refresh()
    }
    const timer = window.setInterval(changed, 30_000)
    window.addEventListener('focus', changed)
    document.addEventListener('visibilitychange', changed)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', changed)
      document.removeEventListener('visibilitychange', changed)
    }
  }, [detailId])

  const apaCitation = useMemo(() => {
    if (!detail || detail.kind !== 'Research/Thesis') return ''
    return buildApaResearchReference({
      authors: detail.author,
      publicationYear: detail.publicationYear,
      title: detail.title,
      department: detail.department || 'Department not recorded',
    })
  }, [detail])

  async function copyApaCitation() {
    setCopyError('')
    try {
      await navigator.clipboard.writeText(apaCitation)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopyError('Clipboard access is unavailable. Select and copy the reference manually.')
    }
  }

  const requestLink = (book: CatalogRecord) =>
    claims && ['Student', 'Faculty'].includes(claims.role)
      ? `/${claims.role.toLowerCase()}/library?titleId=${book.id}&request=1`
      : `/login?catalogTitleId=${book.id}`

  const detailShelfLocation =
    detail?.shelfLocation || detail?.copies?.[0]?.shelf || 'Research Archive'

  const content = (
    <>
      {!embedded && (
        <PublicCatalogWelcome
          role={claims?.role}
          query={params.get('q') ?? ''}
          categories={options?.categories ?? []}
          selectedCategory={params.get('categoryId') ?? ''}
          total={total}
          loading={loading}
          onSearch={(value) => change('q', value)}
          onCategory={(value) => change('categoryId', value)}
        />
      )}
      <section id="catalog" className={embedded ? 'space-y-5' : 'scroll-mt-16 px-5 py-8 sm:px-8'}>
        <div className={embedded ? 'space-y-5' : 'mx-auto max-w-7xl space-y-5'}>
          <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              {embedded && !onViewBook ? (
                <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--sl-text-header)]">
                  {heading}
                </h1>
              ) : (
                <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--sl-text-header)]">
                  {heading}
                </h2>
              )}
              <p className="mt-1 text-sm text-[var(--sl-text-secondary)]">{subtitle}</p>
            </div>
            {embedded && (
              <label className="relative flex w-full items-center sm:w-80">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3.5 text-[var(--sl-text-muted)]"
                  aria-hidden="true"
                />
                <span className="sr-only">Search title, author or ISBN</span>
                <input
                  className="sl-input !pl-10 pr-3"
                  value={params.get('q') ?? ''}
                  onChange={(e) => change('q', e.target.value)}
                  placeholder="Search books, research, author, department..."
                />
              </label>
            )}
          </header>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Catalog collection"
              className="inline-flex flex-wrap items-center gap-1 rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-1 shadow-[var(--sl-shadow-xs)]"
            >
              {COLLECTION_TABS.map((tab) => {
                const active = selectedKind === tab.value
                return (
                  <button
                    key={tab.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => change('kind', tab.value)}
                    className={`min-h-9 rounded-[7px] px-3.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#0b5ea2] text-white shadow-xs'
                        : 'text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-subtle)] hover:text-[var(--sl-text-header)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>

            {showApaGuideControl && (
              <Button
                type="button"
                variant={guideVisible ? 'primary' : 'secondary'}
                size="sm"
                className={
                  guideVisible
                    ? 'bg-[#FFF200] text-[#132a3f] hover:bg-[#f2e500]'
                    : undefined
                }
                onClick={() => setGuideVisible((value) => !value)}
              >
                <BookOpenText size={15} aria-hidden="true" />
                APA reference guide
              </Button>
            )}
          </div>

          {guideVisible && showApaGuideControl && (
            <NoticeBanner tone="info">
              <strong>APA 7:</strong> Author. (Year). <em>Title</em> [Unpublished undergraduate thesis, Department]. STI College Ormoc.
            </NoticeBanner>
          )}
          {error && <NoticeBanner tone="error">{error}</NoticeBanner>}

          <details className="rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] px-4 py-3 shadow-[var(--sl-shadow-xs)]">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-semibold text-[var(--sl-text-header)]">
              <SlidersHorizontal size={15} className="text-[#0b5ea2] dark:text-[#93c5fd]" />
              Filter collection
              <span className="ml-auto font-normal tabular-nums text-[var(--sl-text-muted)]">
                {loading ? 'Loading catalog…' : `${total} entries`}
              </span>
            </summary>
            <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3 lg:grid-cols-5">
              <label className="font-semibold text-[var(--sl-text-header)]">
                Collection
                <select
                  className={catalogInput}
                  value={selectedKind}
                  onChange={(e) => change('kind', e.target.value)}
                >
                  <option value="">Books &amp; research</option>
                  <option value="Book">Books</option>
                  <option value="Research/Thesis">Research / thesis</option>
                </select>
              </label>
              {(['categoryId', 'programId', 'courseId', 'typeId'] as const).map((field, index) => {
                const list = options?.[(['categories', 'programs', 'courses', 'types'] as const)[index]] ?? []
                return (
                  <label key={field} className="font-semibold text-[var(--sl-text-header)]">
                    {['Category', 'Program', 'Course', 'Resource type'][index]}
                    <select
                      className={catalogInput}
                      value={params.get(field) ?? ''}
                      onChange={(e) => {
                        if (field === 'programId') {
                          const next = new URLSearchParams(params)
                          next.delete('courseId')
                          next.delete('page')
                          if (e.target.value) next.set(field, e.target.value)
                          else next.delete(field)
                          setParams(next)
                        } else {
                          change(field, e.target.value)
                        }
                      }}
                    >
                      <option value="">All</option>
                      {list
                        .filter(
                          (o) =>
                            field !== 'courseId' ||
                            !params.get('programId') ||
                            Number(o.programId) === Number(params.get('programId')),
                        )
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )
              })}
            </div>
          </details>

          <p role="status" className="sr-only">
            {loading ? 'Loading catalog…' : `${total} catalog entries`}
          </p>

          <div className="catalog-cover-grid grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((book) => {
              const isResearch = book.kind !== 'Book'
              const available = !isResearch && Number(book.available) > 0
              const noCopies = !isResearch && Number(book.copyCount) === 0
              const status = isResearch
                ? book.accessStatus || 'Library viewing'
                : available
                  ? 'Available'
                  : 'Unavailable'
              const statusTone = isResearch
                ? researchStatusTone(book.accessStatus)
                : available
                  ? 'success'
                  : noCopies
                    ? 'error'
                    : 'warning'
              return (
                <article
                  key={book.id}
                  className="group flex min-w-0 flex-col overflow-hidden rounded-[12px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] shadow-[var(--sl-shadow-xs)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0b5ea2]/40 hover:shadow-[var(--sl-shadow-m)]"
                >
                  <button
                    onClick={() => void open(Number(book.id))}
                    aria-label={`View ${book.title} details`}
                    className={`flex w-full items-center justify-center border-b border-[var(--sl-border)]/70 px-4 py-5 focus-visible:outline-2 focus-visible:outline-offset-[-2] focus-visible:outline-[#0b5ea2] ${
                      isResearch
                        ? 'bg-gradient-to-b from-[#eef2ff] to-[#f8fafc] dark:from-[#1d2038] dark:to-[#1a2232]'
                        : 'bg-gradient-to-b from-[#f0f7ff] to-[#f8fafc] dark:from-[#1b283b] dark:to-[#1a2232]'
                    }`}
                  >
                    <div className="transition-transform duration-200 group-hover:-translate-y-1 group-hover:scale-[1.03]">
                      <CatalogCover
                        title={book.title}
                        src={book.coverImagePath}
                        author={book.author}
                        research={
                          isResearch
                            ? { department: book.department, publicationYear: book.publicationYear }
                            : undefined
                        }
                        className="h-40 w-28 rounded-[6px] shadow-[0_8px_18px_-4px_rgba(19,42,63,0.28)] sm:h-44 sm:w-32"
                      />
                    </div>
                  </button>
                  <div className="flex flex-1 flex-col p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <StatusBadge status={status} tone={statusTone} />
                      {isResearch && book.publicationYear ? (
                        <span className="text-[11px] font-semibold tabular-nums text-[var(--sl-text-muted)]">
                          {book.publicationYear}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="mt-2.5 min-h-[2.5rem] text-sm font-semibold leading-5 text-[var(--sl-text-header)]">
                      <button
                        onClick={() => void open(Number(book.id))}
                        title={book.title}
                        className="line-clamp-2 text-left hover:text-[#0b5ea2] hover:underline dark:hover:text-[#93c5fd]"
                      >
                        {book.title}
                      </button>
                    </h3>
                    <p
                      className="mt-1 truncate text-xs text-[var(--sl-text-secondary)]"
                      title={book.author}
                    >
                      {book.author || 'Author not recorded'}
                    </p>
                    {isResearch && book.department ? (
                      <p className="mt-1 truncate text-[11px] font-medium text-[#0f766e] dark:text-[#5eead4]">
                        {book.department}
                      </p>
                    ) : null}
                    {isResearch && book.shelfLocation ? (
                      <p className="mt-1 truncate text-[11px] text-[var(--sl-text-muted)]">
                        Shelf: {book.shelfLocation}
                      </p>
                    ) : null}
                    {isResearch && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--sl-text-muted)]">
                        In-library reference · View only
                      </p>
                    )}
                    {!isResearch && (
                      <p className="mt-2 text-xs text-[var(--sl-text-muted)]">
                        Copies:{' '}
                        <strong className="font-semibold tabular-nums text-[var(--sl-text-header)]">
                          {Number(book.available)}
                        </strong>{' '}
                        of {Number(book.copyCount)} available
                      </p>
                    )}
                    {!isResearch && (
                      <BookAvailabilityInfo
                        available={Number(book.available)}
                        total={Number(book.copyCount)}
                        borrowed={Number(book.borrowed ?? 0)}
                        reserved={Number(book.reserved ?? 0)}
                      />
                    )}
                    <div className="mt-auto space-y-2 border-t border-[var(--sl-border)] pt-3 text-xs font-semibold">
                      {!isResearch &&
                        (renderBookAction
                          ? renderBookAction(book)
                          : Number(book.copyCount) > 0 && (
                              <Link
                                className="inline-flex min-h-9 w-full items-center justify-center rounded-[6px] bg-[#0b5ea2] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#094e87]"
                                to={requestLink(book)}
                                state={{ catalogLocation: location }}
                              >
                                {Number(book.available) > 0 ? 'Borrow book' : 'Reserve book'}
                              </Link>
                            ))}
                      <button
                        onClick={() => void open(Number(book.id))}
                        className="inline-flex min-h-8 w-full items-center justify-center rounded-[6px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/55 px-2.5 py-1.5 text-xs font-semibold text-[#0b5ea2] transition-colors hover:bg-[#0b5ea2]/10 dark:text-[#93c5fd]"
                      >
                        View details
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>

          {!loading && !items.length && !error && (
            <SectionCard className="p-8 text-center">
              <p className="text-sm font-medium text-[var(--sl-text-secondary)]">
                No catalog entries match these filters.
              </p>
              {['q', 'kind', 'categoryId', 'programId', 'courseId', 'typeId'].some((key) =>
                Boolean(params.get(key)),
              ) ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-4"
                  onClick={() => {
                    const next = new URLSearchParams(params)
                    for (const key of ['q', 'kind', 'categoryId', 'programId', 'courseId', 'typeId', 'page']) {
                      next.delete(key)
                    }
                    setParams(next)
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </SectionCard>
          )}

          <div className="flex items-center justify-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => change('page', String(page - 1))}
            >
              Previous
            </Button>
            <span className="text-xs font-semibold tabular-nums text-[var(--sl-text-secondary)]">
              Page {page}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page * 24 >= total || loading}
              onClick={() => change('page', String(page + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      </section>

      {detail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="public-book-title"
          className="sl-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-[#132a3f]/65 p-3 backdrop-blur-[3px] sm:p-6"
        >
          <button
            className="absolute inset-0"
            aria-label="Close catalog details"
            onClick={() => setDetail(null)}
          />
          <section className="sl-book-modal-in relative z-10 flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-[16px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-2xl">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--sl-border)] px-5 py-4 sm:px-7">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0f766e] dark:text-[#5eead4]">
                  {detail.kind === 'Research/Thesis' ? 'Research & thesis' : 'Catalog details'}
                </p>
                <h2
                  id="public-book-title"
                  className="mt-0.5 font-display text-lg font-bold text-[var(--sl-text-header)] sm:text-xl"
                >
                  {detail.title}
                </h2>
              </div>
              <button
                aria-label="Close details"
                onClick={() => setDetail(null)}
                className="rounded-[8px] border border-[var(--sl-border-strong)] p-2 text-[var(--sl-text-secondary)] hover:bg-[var(--sl-bg-hover)]"
              >
                <X size={18} />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_310px] lg:overflow-hidden">
              <div className="min-w-0 space-y-5 p-5 sm:p-7 lg:overflow-y-auto">
                {detail.kind === 'Research/Thesis' ? (
                  <>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full bg-[#0b5ea2]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#0b5ea2] dark:bg-[#0b5ea2]/25 dark:text-[#93c5fd]">
                          View only
                        </span>
                        <StatusBadge
                          status={detail.accessStatus || 'Available'}
                          tone={researchStatusTone(detail.accessStatus || 'Available')}
                        />
                      </div>
                      <p className="mt-2 text-sm font-medium text-[var(--sl-text-secondary)]">
                        {detail.author || 'Author not recorded'}
                      </p>
                    </div>

                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Department
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.department || 'Department not recorded'}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Year
                        </dt>
                        <dd className="mt-0.5 font-semibold tabular-nums text-[var(--sl-text-header)]">
                          {detail.publicationYear ?? 'Not recorded'}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Shelf location
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detailShelfLocation}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Adviser
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.adviser || 'Not recorded'}
                        </dd>
                      </div>
                    </dl>

                    {detail.keywords ? (
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <p className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Keywords
                        </p>
                        <p className="mt-1 text-sm text-[var(--sl-text-header)]">{detail.keywords}</p>
                      </div>
                    ) : null}

                    <CatalogDetailsPanel titleId={Number(detail.id)} />

                    <section className="rounded-[10px] border border-[var(--sl-border)] p-4">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--sl-text-muted)]">
                        Abstract
                      </h3>
                      <div className="mt-3 max-h-72 overflow-y-auto rounded-[8px] bg-[var(--sl-bg-subtle)]/65 p-4">
                        <p className="whitespace-pre-wrap text-sm leading-7 text-[var(--sl-text)]">
                          {detail.abstract || 'No abstract has been recorded for this research entry.'}
                        </p>
                      </div>
                    </section>

                    <section className="rounded-[10px] border border-[var(--sl-border)] p-4">
                      {copyError ? (
                        <div className="mb-3">
                          <NoticeBanner tone="error">{copyError}</NoticeBanner>
                        </div>
                      ) : null}
                      <div>
                        <label
                          htmlFor="research-apa"
                          className="text-xs font-semibold text-[var(--sl-text-header)]"
                        >
                          APA 7th Edition reference
                        </label>
                        <textarea
                          id="research-apa"
                          readOnly
                          rows={3}
                          value={apaCitation}
                          className="sl-input mt-1.5 !h-auto min-h-24 resize-none py-2.5 leading-relaxed"
                        />
                        <button
                          type="button"
                          onClick={() => void copyApaCitation()}
                          className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b5ea2] hover:underline dark:text-[#93c5fd]"
                        >
                          {copied ? <Check size={15} /> : <Clipboard size={15} />}
                          {copied ? 'Copied' : 'Copy to clipboard'}
                        </button>
                      </div>
                    </section>

                    {detail.copies.length > 0 && (
                      <div>
                        <h3 className="font-display text-sm font-semibold text-[var(--sl-text-header)]">
                          Individual physical copies
                        </h3>
                        <div className="mt-3 overflow-hidden rounded-[8px] border border-[var(--sl-border)]">
                          <ResponsiveTable label="Individual physical copies">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
                                <tr>
                                  <th scope="col" className="px-3 py-2.5">Accession</th>
                                  <th scope="col" className="px-3 py-2.5">Status &amp; condition</th>
                                  <th scope="col" className="px-3 py-2.5">Shelf</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[var(--sl-border)]">
                                {detail.copies.map((copy) => (
                                  <tr key={copy.id}>
                                    <td className="px-3 py-2.5 font-semibold text-[var(--sl-text-header)]">
                                      {copy.accession}
                                    </td>
                                    <td className="px-3 py-2.5 text-[var(--sl-text-secondary)]">
                                      {copy.availability} · {copy.condition}
                                    </td>
                                    <td className="px-3 py-2.5 text-[var(--sl-text-secondary)]">
                                      Shelf: {copy.shelf}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </ResponsiveTable>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-[var(--sl-text-secondary)]">{detail.author}</p>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">ISBN</dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.isbn || 'Not recorded'}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Publication year
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.publicationYear ?? 'Not recorded'}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Publisher
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.publisher || 'Not recorded'}
                        </dd>
                      </div>
                      <div className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]/45 p-3">
                        <dt className="text-[11px] font-semibold uppercase text-[var(--sl-text-muted)]">
                          Category
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[var(--sl-text-header)]">
                          {detail.category || 'Not recorded'}
                        </dd>
                      </div>
                    </dl>
                    {detail.abstract && (
                      <p className="whitespace-pre-wrap rounded-[8px] bg-[var(--sl-bg-subtle)] p-4 text-sm leading-relaxed text-[var(--sl-text)]">
                        {detail.abstract}
                      </p>
                    )}
                    <CatalogDetailsPanel titleId={Number(detail.id)} />
                    <BookAvailabilityInfo
                      available={Number(detail.available)}
                      total={Number(detail.copyCount)}
                      borrowed={Number(detail.borrowed ?? 0)}
                      reserved={Number(detail.reserved ?? 0)}
                    />
                    <div>
                      <h3 className="font-display text-sm font-semibold text-[var(--sl-text-header)]">
                        Individual physical copies
                      </h3>
                      {detail.copies.length ? (
                        <div className="mt-3 overflow-hidden rounded-[8px] border border-[var(--sl-border)]">
                          <ResponsiveTable label="Individual physical copies">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-[var(--sl-border)] bg-[var(--sl-bg-subtle)]">
                                <tr>
                                  <th scope="col" className="px-3 py-2.5">Accession</th>
                                  <th scope="col" className="px-3 py-2.5">Status &amp; condition</th>
                                  <th scope="col" className="px-3 py-2.5">Shelf / Dewey</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[var(--sl-border)]">
                                {detail.copies.map((copy) => (
                                  <tr key={copy.id}>
                                    <td className="px-3 py-2.5 font-semibold text-[var(--sl-text-header)]">
                                      {copy.accession}
                                    </td>
                                    <td className="px-3 py-2.5 text-[var(--sl-text-secondary)]">
                                      {copy.availability} · {copy.condition}
                                    </td>
                                    <td className="px-3 py-2.5 text-[var(--sl-text-secondary)]">
                                      <span className="block">Shelf: {copy.shelf}</span>
                                      <span className="text-[11px] text-[var(--sl-text-muted)]">
                                        Dewey: {copy.deweyCode ?? 'Not assigned'} {copy.deweyDescription}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </ResponsiveTable>
                        </div>
                      ) : (
                        <p className="mt-2 text-sm text-[var(--sl-text-muted)]">
                          No active physical copies recorded.
                        </p>
                      )}
                    </div>
                    {renderBookAction ? (
                      <div>{renderBookAction(detail)}</div>
                    ) : (
                      Number(detail.copyCount) > 0 && (
                        <Link
                          className="inline-flex min-h-10 items-center justify-center rounded-[6px] bg-[#0b5ea2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094e87]"
                          to={requestLink(detail)}
                          state={{ catalogLocation: location }}
                        >
                          {Number(detail.available) > 0 ? 'Borrow book' : 'Reserve book'}
                        </Link>
                      )
                    )}
                  </>
                )}
              </div>

              <aside className="relative flex flex-col items-center justify-center border-t border-[var(--sl-border)] bg-gradient-to-br from-[#132a3f] via-[#0b5ea2] to-[#0f766e] p-6 text-white lg:border-l lg:border-t-0">
                <div className="sl-book-pop">
                  <CatalogCover
                    key={detail.id}
                    title={detail.title}
                    src={detail.coverImagePath}
                    author={detail.author}
                    research={
                      detail.kind === 'Research/Thesis'
                        ? { department: detail.department, publicationYear: detail.publicationYear }
                        : undefined
                    }
                    className="h-64 w-44 rounded-[10px] border-2 border-white/25 shadow-[0_24px_45px_-12px_rgba(7,20,36,0.65)] sm:h-72 sm:w-48"
                  />
                </div>
                {detail.kind === 'Research/Thesis' && (
                  <div className="mt-5 w-full rounded-[10px] bg-white/10 px-4 py-3 text-center ring-1 ring-white/15 backdrop-blur-xs">
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FFF200]">
                      In-library reference
                    </p>
                    <p className="mt-1 font-display text-base font-bold text-white">
                      {detailShelfLocation}
                    </p>
                    <p className="mt-0.5 text-xs text-white/80">
                      {detail.department || 'Department not recorded'}
                      {detail.publicationYear ? ` · ${detail.publicationYear}` : ''}
                    </p>
                  </div>
                )}
              </aside>
            </div>
          </section>
        </div>
      )}
    </>
  )

  return embedded ? (
    <div className="text-[var(--sl-text)]">{content}</div>
  ) : (
    <main className="min-h-screen bg-[var(--sl-bg)] text-[var(--sl-text)]">{content}</main>
  )
}
