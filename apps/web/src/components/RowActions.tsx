import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'

const OPEN_EVENT = 'smartlib:row-actions-open'
const MENU_WIDTH = 224
const MENU_GAP = 6
const VIEWPORT_PADDING = 8

type MenuPosition = { top: number; left: number }

/** Contextual row action menu rendered in a fixed portal so opening it never stretches table rows or clips inside overflow containers. */
export function RowActions({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const disclosure = useRef<HTMLDetailsElement>(null)
  const trigger = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<MenuPosition>({ top: 0, left: 0 })

  const close = useCallback((restoreFocus = false) => {
    setOpen(false)
    if (disclosure.current) disclosure.current.open = false
    if (restoreFocus) trigger.current?.focus()
  }, [])

  const updatePosition = useCallback(() => {
    const anchor = trigger.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const menuWidth = menu.current?.offsetWidth || MENU_WIDTH
    const menuHeight = menu.current?.offsetHeight || 0
    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - menuWidth - VIEWPORT_PADDING)
    const left = Math.min(maxLeft, Math.max(VIEWPORT_PADDING, rect.right - menuWidth))
    const fitsBelow = rect.bottom + MENU_GAP + menuHeight <= window.innerHeight - VIEWPORT_PADDING
    const fitsAbove = rect.top - MENU_GAP - menuHeight >= VIEWPORT_PADDING
    const top = !fitsBelow && fitsAbove
      ? rect.top - MENU_GAP - menuHeight
      : Math.max(VIEWPORT_PADDING, rect.bottom + MENU_GAP)
    setPosition({ top, left })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }))

    function handleOtherOpen(event: Event) {
      if ((event as CustomEvent<string>).detail !== id) close()
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (disclosure.current?.contains(target) || menu.current?.contains(target)) return
      close()
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close(true)
    }

    window.addEventListener(OPEN_EVENT, handleOtherOpen)
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', updatePosition, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      window.removeEventListener(OPEN_EVENT, handleOtherOpen)
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', updatePosition, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [open, id, close, updatePosition])

  return (
    <details
      ref={disclosure}
      open={open}
      className="group inline-block"
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <summary
        id={id}
        ref={trigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={event => {
          event.preventDefault()
          setOpen(prev => !prev)
        }}
        className="inline-flex min-h-[36px] min-w-[104px] cursor-pointer list-none items-center justify-between gap-2 rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--sl-text-header)] shadow-[var(--sl-shadow-xs)] transition-colors hover:bg-[var(--sl-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b5ea2] dark:border-white/20 dark:bg-[#232634] dark:text-[#f7f9ff] dark:hover:bg-white/10 [&::-webkit-details-marker]:hidden"
      >
        Actions <ChevronDown size={15} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menu}
              role="menu"
              aria-labelledby={id}
              style={{ position: 'fixed', top: position.top, left: position.left, width: MENU_WIDTH }}
              className="z-[70] grid gap-0.5 rounded-[8px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] p-1 shadow-[var(--sl-shadow-l)] dark:border-white/15 dark:bg-[#1e2230] [&>a]:flex [&>a]:min-h-[36px] [&>a]:w-full [&>a]:items-center [&>a]:justify-start [&>a]:gap-2 [&>a]:whitespace-normal [&>a]:rounded-[5px] [&>a]:px-2.5 [&>a]:py-1.5 [&>a]:text-left [&>a]:text-xs [&>a]:font-medium [&>a]:text-[var(--sl-text)] [&>a]:hover:bg-[var(--sl-bg-hover)] [&>button]:flex [&>button]:min-h-[36px] [&>button]:w-full [&>button]:items-center [&>button]:justify-start [&>button]:gap-2 [&>button]:whitespace-normal [&>button]:rounded-[5px] [&>button]:px-2.5 [&>button]:py-1.5 [&>button]:text-left [&>button]:text-xs [&>button]:font-medium [&>button]:text-[var(--sl-text)] [&>button]:hover:bg-[var(--sl-bg-hover)] [&>button:disabled]:cursor-not-allowed [&>button:disabled]:opacity-45 [&>button:disabled]:hover:bg-transparent"
              onClick={event => {
                const control = event.target instanceof Element ? event.target.closest('button, a') : null
                if (control && !control.hasAttribute('disabled')) close(true)
              }}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </details>
  )
}
