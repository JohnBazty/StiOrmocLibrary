import { Children, cloneElement, isValidElement, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

type Element = ReactElement<{ children?: ReactNode; colSpan?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>

function headerText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!isValidElement(node)) return Children.toArray(node).map(headerText).join(' ')
  if ((node as Element).props['aria-hidden'] === true || (node as Element).props['aria-hidden'] === 'true') return ''
  return headerText((node as Element).props.children)
}

function headings(node: ReactNode): string[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement(child)) return []
    const element = child as Element
    return element.type === 'th' ? [headerText(element.props.children).replace(/\s+/g, ' ').trim()] : headings(element.props.children)
  })
}

function annotateRows(node: ReactNode, labels: string[]): ReactNode {
  return Children.map(node, child => {
    if (!isValidElement(child)) return child
    const element = child as Element
    if (element.type === 'tr') {
      let column = 0
      return cloneElement(element, {}, Children.map(element.props.children, cell => {
        if (!isValidElement(cell)) return cell
        const entry = cell as Element
        const span = entry.props.colSpan ?? 1
        const label = span === 1 ? labels[column] : undefined
        column += span
        if (entry.type !== 'td' || !label) return entry
        return cloneElement(entry, { 'data-label': label } as object,
          <div className="responsive-cell-value">{entry.props.children}</div>)
      }))
    }
    return cloneElement(element, {}, annotateRows(element.props.children, labels))
  })
}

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

/** A single semantic table; phone layouts retain all values and interactive cells, with built-in pagination (max 10 rows for standard tables, 5 rows for wide/large 7+ column tables). */
export function ResponsiveTable({
  children,
  label = 'Records',
  className = '',
  pageSize,
  paginate = true,
}: {
  children: ReactElement<{ children?: ReactNode }>
  label?: string
  className?: string
  pageSize?: number
  paginate?: boolean
}) {
  const [page, setPage] = useState(1)

  const sections = Children.toArray(children.props.children)
  const head = sections.find(section => isValidElement(section) && section.type === 'thead') as Element | undefined
  const body = sections.find(section => isValidElement(section) && section.type === 'tbody') as Element | undefined
  const labels = headings(head?.props.children)
  const defaultPageSize = labels.length >= 7 ? 5 : 10
  const effectivePageSize = Math.max(1, Math.min(10, pageSize ?? defaultPageSize))

  const bodyItems = body ? Children.toArray(body.props.children) : []
  const totalRows = bodyItems.length
  const totalPages = Math.max(1, Math.ceil(totalRows / effectivePageSize))
  const safePage = Math.min(page, totalPages)
  const shouldPaginate = paginate && totalRows > effectivePageSize

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const startIndex = shouldPaginate ? (safePage - 1) * effectivePageSize : 0
  const visibleItems = shouldPaginate ? bodyItems.slice(startIndex, startIndex + effectivePageSize) : bodyItems

  const table = cloneElement(children, {}, sections.map(section => {
    if (!isValidElement(section) || section.type !== 'tbody') return section
    return cloneElement(section as Element, {}, annotateRows(visibleItems, labels))
  }))

  const rangeStart = totalRows === 0 ? 0 : startIndex + 1
  const rangeEnd = Math.min(totalRows, startIndex + visibleItems.length)

  return (
    <div className="min-w-0">
      <div className={`responsive-table ${className}`} role="region" aria-label={label} tabIndex={0}>
        {table}
      </div>
      {shouldPaginate ? (
        <div className="flex flex-col gap-2.5 border-t border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-2.5">
          <span className="tabular-nums text-[var(--sl-text-secondary)]">
            Showing <strong className="font-semibold text-[var(--sl-text-header)]">{rangeStart}–{rangeEnd}</strong> of{' '}
            <strong className="font-semibold text-[var(--sl-text-header)]">{totalRows}</strong>
          </span>
          <nav aria-label={`${label} pagination`} className="flex flex-wrap items-center gap-1.5 sm:gap-1">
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
    </div>
  )
}
