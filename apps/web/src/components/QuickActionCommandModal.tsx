import {
  BookMarked,
  BookOpen,
  CircleDollarSign,
  ClipboardCheck,
  Command,
  FileText,
  LibraryBig,
  QrCode,
  Search,
  ShoppingCart,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LumoDialog } from './ui'
import { AttendanceScannerModal } from '../features/attendance/AttendanceScannerModal'
import { CirculationDesk } from '../features/circulation/CirculationDesk'

type PortalRole = 'student' | 'faculty' | 'librarian' | 'admin' | 'staff'

interface QuickActionItem {
  id: string
  label: string
  description: string
  shortcut: string
  altKey?: string
  icon: LucideIcon
  run: () => void
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export function QuickActionCommandModal({
  role,
  open,
  onOpenChange,
}: {
  role: PortalRole
  open: boolean
  onOpenChange: (next: boolean) => void
}) {
  const navigate = useNavigate()
  const isStaff = role === 'librarian' || role === 'admin' || role === 'staff'
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [activeModal, setActiveModal] = useState<'desk' | 'attendance' | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const closePalette = useCallback(() => {
    onOpenChange(false)
    setQuery('')
    setActiveIndex(0)
  }, [onOpenChange])

  const actions = useMemo<QuickActionItem[]>(() => {
    if (isStaff) {
      return [
        {
          id: 'borrow-return-modal',
          label: 'Open Circulation Desk (Borrow & Return)',
          description: 'Scan a borrower pass and book barcode without leaving this page.',
          shortcut: 'Alt+B',
          altKey: 'b',
          icon: BookOpen,
          run: () => {
            closePalette()
            setActiveModal('desk')
          },
        },
        {
          id: 'attendance-modal',
          label: 'Open Attendance Scanner',
          description: 'Check a student or faculty member in or out right here.',
          shortcut: 'Alt+A',
          altKey: 'a',
          icon: QrCode,
          run: () => {
            closePalette()
            setActiveModal('attendance')
          },
        },
        {
          id: 'catalog',
          label: 'Manage Catalog & Add Books',
          description: 'Search titles, add new books, or edit physical copies.',
          shortcut: 'Alt+C',
          altKey: 'c',
          icon: LibraryBig,
          run: () => {
            closePalette()
            navigate(`/${role}/catalog`)
          },
        },
        {
          id: 'fines',
          label: 'Fines & Collections',
          description: 'Collect overdue fines, view collections, and print receipts.',
          shortcut: 'Alt+F',
          altKey: 'f',
          icon: CircleDollarSign,
          run: () => {
            closePalette()
            navigate(`/${role}/fines`)
          },
        },
        {
          id: 'clearance',
          label: 'Student Clearance',
          description: 'Review clearance holds and lost-book decisions.',
          shortcut: 'Alt+K',
          altKey: 'k',
          icon: ClipboardCheck,
          run: () => {
            closePalette()
            navigate(`/${role}/clearance`)
          },
        },
        {
          id: 'audit-logs',
          label: 'Audit Logs',
          description: 'Inspect recorded system activity and admin actions.',
          shortcut: 'Alt+L',
          altKey: 'l',
          icon: FileText,
          run: () => {
            closePalette()
            navigate(`/${role}/audit-logs`)
          },
        },
      ]
    }

    return [
      {
        id: 'catalog',
        label: 'Browse Library Catalog',
        description: 'Search books, check shelf availability, or add to cart.',
        shortcut: 'Alt+C',
        altKey: 'c',
        icon: LibraryBig,
        run: () => {
          closePalette()
          navigate(`/${role}/catalog`)
        },
      },
      {
        id: 'cart',
        label: 'Open Book Cart',
        description: 'Review selected books and submit your borrow request.',
        shortcut: 'Alt+B',
        altKey: 'b',
        icon: ShoppingCart,
        run: () => {
          closePalette()
          navigate(`/${role}/cart`)
        },
      },
      {
        id: 'my-books',
        label: 'My Borrowed Books',
        description: 'Check due dates, renewals, and active loans.',
        shortcut: 'Alt+M',
        altKey: 'm',
        icon: BookMarked,
        run: () => {
          closePalette()
          navigate(`/${role}/borrowing`)
        },
      },
      {
        id: 'reservations',
        label: 'Requests & Reservations',
        description: 'Track pickup-ready books and waiting list positions.',
        shortcut: 'Alt+R',
        altKey: 'r',
        icon: BookOpen,
        run: () => {
          closePalette()
          navigate(`/${role}/reservations`)
        },
      },
      {
        id: 'attendance',
        label: 'Library Attendance & Pass',
        description: 'Open your digital library pass and attendance history.',
        shortcut: 'Alt+A',
        altKey: 'a',
        icon: QrCode,
        run: () => {
          closePalette()
          navigate(`/${role}/attendance`)
        },
      },
    ]
  }, [isStaff, role, closePalette, navigate])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return actions
    return actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q)
        || item.description.toLowerCase().includes(q)
        || item.shortcut.toLowerCase().includes(q),
    )
  }, [actions, query])

  useEffect(() => {
    if (open) {
      window.setTimeout(() => searchRef.current?.focus(), 0)
    }
  }, [open])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onOpenChange(!open)
        return
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !isEditableTarget(event.target)) {
        const key = event.key.toLowerCase()
        const match = actions.find((item) => item.altKey === key)
        if (match) {
          event.preventDefault()
          match.run()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actions, open, onOpenChange])

  const clampedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1))

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-[75] flex items-start justify-center bg-slate-950/55 p-4 pt-[10vh] backdrop-blur-[2px]"
          onClick={closePalette}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Quick actions"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                closePalette()
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActiveIndex((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0))
              } else if (event.key === 'Enter' && filtered[clampedIndex]) {
                event.preventDefault()
                filtered[clampedIndex].run()
              }
            }}
            className="w-full max-w-lg overflow-hidden rounded-[12px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-[var(--sl-shadow-l)]"
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--sl-border)] px-4 py-3">
              <Search size={17} aria-hidden="true" className="shrink-0 text-[var(--sl-text-muted)]" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActiveIndex(0)
                }}
                placeholder="Type an action or shortcut (e.g. Borrow, Attendance, Catalog)…"
                aria-label="Search quick actions"
                className="w-full bg-transparent text-sm text-[var(--sl-text-header)] outline-none placeholder:text-[var(--sl-text-muted)]"
              />
              <button
                type="button"
                onClick={closePalette}
                aria-label="Close quick actions"
                className="rounded-md p-1 text-[var(--sl-text-muted)] hover:bg-[var(--sl-bg-hover)]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <ul role="listbox" aria-label="Available quick actions" className="max-h-80 overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <li className="px-3 py-6 text-center text-sm text-[var(--sl-text-muted)]">
                  No matching actions found.
                </li>
              ) : (
                filtered.map((item, index) => {
                  const Icon = item.icon
                  const isActive = index === clampedIndex
                  return (
                    <li key={item.id} role="option" aria-selected={isActive}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={item.run}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition ${
                          isActive
                            ? 'bg-[#0b5ea2]/12 text-[#0b5ea2] dark:bg-sky-400/15 dark:text-sky-200'
                            : 'text-[var(--sl-text)] hover:bg-[var(--sl-bg-hover)]'
                        }`}
                      >
                        <Icon size={17} aria-hidden="true" className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{item.label}</p>
                          <p className="truncate text-xs text-[var(--sl-text-muted)]">{item.description}</p>
                        </div>
                        <kbd className="shrink-0 rounded border border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--sl-text-secondary)]">
                          {item.shortcut}
                        </kbd>
                      </button>
                    </li>
                  )
                })
              )}
            </ul>
            <div className="flex items-center justify-between border-t border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-4 py-2 text-[11px] text-[var(--sl-text-muted)]">
              <span className="inline-flex items-center gap-1">
                <Command size={12} aria-hidden="true" /> Use ↑↓ and Enter to run, or press shortcut keys directly.
              </span>
              <span>Esc to close</span>
            </div>
          </div>
        </div>
      ) : null}

      {activeModal === 'desk' ? (
        <LumoDialog
          size="lg"
          title="Quick Circulation Desk"
          description="Scan a borrower pass and book barcode to borrow or return right away."
          onClose={() => setActiveModal(null)}
        >
          <CirculationDesk onChanged={() => {}} />
        </LumoDialog>
      ) : null}

      {activeModal === 'attendance' ? (
        <AttendanceScannerModal
          open={true}
          onClose={() => setActiveModal(null)}
        />
      ) : null}
    </>
  )
}
