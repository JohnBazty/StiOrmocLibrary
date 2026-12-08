import { AdminSidebarNavigation } from './AdminSidebarNavigation'
import { BrandLogo } from '../components/BrandLogo'
import { AdminRightQuickSidebar } from './AdminRightQuickSidebar'
import { librarianNav } from './admin-navigation'
import { AttendanceConfirmationPrompt } from '../features/attendance/AttendanceConfirmationPrompt'
import {
  AlertTriangle,
  BadgeCheck,
  Bell,
  BookMarked,
  BookOpen,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  FileText,
  LayoutDashboard,
  LibraryBig,
  Lock,
  LogOut,
  Menu,
  Map,
  Megaphone,
  Printer,
  QrCode,
  Search,
  ShoppingCart,
  Users,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { cn } from '../components/ui'
import { getCurrentIdentity } from '../features/auth/auth-storage'
import { logout } from '../features/auth/auth-api'
import { AttendanceFab } from '../features/attendance/AttendanceFab'
import { useMockAuth } from '../features/inventory/MockAuthContext'
import { ThemeToggle } from '../features/theme/ThemeToggle'
import { SessionActivity } from '../features/auth/SessionActivity'
import { NotificationShortcut } from '../features/notifications/NotificationShortcut'
import { notificationApi } from '../features/notifications/notification-api'
import { formatManilaTime12 } from '../features/notifications/LibrarySchedulePage'
import type { ManagedLibrarySchedule } from '../features/notifications/types'
import { SidebarAccountCard } from './SidebarAccountCard'
import { QuickActionCommandModal } from '../components/QuickActionCommandModal'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import {
  LEFT_SIDEBAR_COLLAPSE_THRESHOLD,
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  loadWorkspaceLayoutPrefs,
  saveWorkspaceLayoutPrefs,
} from './workspace-layout-prefs'

function getPatronLibraryClosedReason(schedule: ManagedLibrarySchedule | null, now = new Date()): string | null {
  if (!schedule) return null
  const shifted = new Date(now.getTime() + 8 * 3600_000)
  const dateKey = shifted.toISOString().slice(0, 10)
  const timeHHMM = shifted.toISOString().slice(11, 16)
  const jsDay = shifted.getUTCDay()
  const dayOfWeek = jsDay === 0 ? 7 : jsDay

  const closures = Array.isArray(schedule.upcomingClosures) ? schedule.upcomingClosures : []
  const closure = closures.find((c) => c.date === dateKey)
  if (closure) {
    if (closure.startsAt && closure.endsAt) {
      const startHHMM = closure.startsAt.slice(0, 5)
      const endHHMM = closure.endsAt.slice(0, 5)
      if (timeHHMM >= startHHMM && timeHHMM < endHHMM) {
        return `${closure.reason} (${formatManilaTime12(startHHMM)} – ${formatManilaTime12(endHHMM)} Manila time)`
      }
    } else {
      return `${closure.reason} (Closed all day)`
    }
  }

  const weekly = Array.isArray(schedule.weekly) ? schedule.weekly : []
  const rule = weekly.find((d) => d.dayOfWeek === dayOfWeek)
  if (!rule || !rule.isOpen || !rule.opensAt || !rule.closesAt) {
    return 'Scheduled weekly closed day'
  }
  const opensHHMM = rule.opensAt.slice(0, 5)
  const closesHHMM = rule.closesAt.slice(0, 5)
  if (timeHHMM < opensHHMM || timeHHMM >= closesHHMM) {
    return `Outside library operating hours (${formatManilaTime12(opensHHMM)} – ${formatManilaTime12(closesHHMM)} Manila time)`
  }
  return null
}

type Role = 'student' | 'faculty' | 'admin' | 'librarian' | 'staff'
type NavItem = { label: string; to: string; icon: LucideIcon; section?: string }

const userNav = (role: 'student' | 'faculty'): NavItem[] => {
  const prefix = role === 'faculty' ? '/faculty' : '/student'
  return [
    { label: 'Dashboard', to: `${prefix}/dashboard`, icon: LayoutDashboard },
    { label: 'Library catalog', to: `${prefix}/library`, icon: BookOpen, section: 'Explore library' },
    { label: 'Research & thesis', to: `${prefix}/research`, icon: FileText },
    { label: 'Library schedule', to: `${prefix}/library-schedule`, icon: CalendarClock },
    { label: 'Library floor plan', to: `${prefix}/floor-plan`, icon: Map },
    { label: 'Book cart', to: `${prefix}/cart`, icon: ShoppingCart, section: 'My borrowing' },
    { label: 'Requests & reservations', to: `${prefix}/reservations`, icon: BookMarked },
    { label: 'Borrowing history', to: `${prefix}/borrowing`, icon: CalendarClock },
    { label: 'Printing service', to: `${prefix}/printing`, icon: Printer, section: 'Services' },
    { label: 'QR attendance', to: `${prefix}/attendance`, icon: QrCode },
    { label: 'Fines', to: `${prefix}/fines`, icon: CircleDollarSign, section: 'Payments & clearance' },
    { label: 'Payment records', to: `${prefix}/transactions`, icon: CircleDollarSign },
    { label: 'Clearance status', to: `${prefix}/clearance`, icon: BadgeCheck },
    { label: 'My profile', to: `${prefix}/profile`, icon: UserRound, section: 'My account' },
  ]
}

const adminNav: NavItem[] = [
  { label: 'Dashboard', to: '/admin/dashboard', icon: LayoutDashboard, section: 'Accounts' },
  { label: 'Users', to: '/admin/users', icon: Users },
  { label: 'QR Roster', to: '/admin/student-qr-roster', icon: QrCode },
  { label: 'Clearance', to: '/admin/clearance', icon: ClipboardCheck },
  { label: 'Library schedule', to: '/admin/library-schedule', icon: CalendarClock },
  { label: 'Notifications', to: '/admin/notifications', icon: Bell },
]
const staffNav: NavItem[] = [
  { label: 'Dashboard', to: '/staff/dashboard', icon: LayoutDashboard, section: 'My tasks' },
  { label: 'Borrow & return', to: '/staff/circulation', icon: CalendarClock },
  { label: 'Printing queue', to: '/staff/printing', icon: Printer },
  { label: 'GCash payments', to: '/staff/payments', icon: CircleDollarSign },
  { label: 'Attendance', to: '/staff/attendance', icon: QrCode },
  { label: 'Notifications', to: '/staff/notifications', icon: Bell },
  { label: 'My profile', to: '/staff/profile', icon: UserRound },
]
const navigation = (role: Role): NavItem[] => role === 'admin' ? adminNav : role === 'librarian' ? librarianNav : role === 'staff' ? staffNav : userNav(role)

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BrandLogo className="h-10 w-10 shadow-sm" />
      {!compact ? <div className="min-w-0"><p className="truncate font-display text-sm font-black leading-tight tracking-tight text-white">STI COLLEGE ORMOC</p><p className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-white/70">ILMS</p></div> : null}
    </div>
  )
}

function Sidebar({
  role,
  open,
  desktopCollapsed,
  width,
  isResizing,
  onClose,
  onResize,
  onToggleDesktopCollapse,
  onCollapseDesktop,
  onResizingChange,
}: {
  role: Role
  open: boolean
  desktopCollapsed: boolean
  width: number
  isResizing: boolean
  onClose: () => void
  onResize: (nextWidth: number) => void
  onToggleDesktopCollapse: () => void
  onCollapseDesktop: () => void
  onResizingChange: (active: boolean) => void
}) {
  const [mobile, setMobile] = useState(() => window.matchMedia?.('(max-width: 1023px)').matches ?? false)
  const [hoveredRail, setHoveredRail] = useState<{ label: string; top: number } | null>(null)
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 1023px)')
    if (!media) return
    const update = () => setMobile(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (!desktopCollapsed) setHoveredRail(null)
  }, [desktopCollapsed])
  const nav = navigation(role)
  const preview = useMockAuth()
  const claims = preview.identity ?? getCurrentIdentity()
  const isCompactRail = !mobile && desktopCollapsed
  const isInert = mobile ? !open : false
  const initials = (claims?.fullName || claims?.schoolId || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() ?? '')
    .join('') || 'U'
  return (
    <>
      {open ? <button aria-label="Close navigation" onClick={onClose} className="fixed inset-0 z-40 bg-[#0b5ea2]/45 backdrop-blur-sm lg:hidden" /> : null}
      <aside
        id="portal-navigation"
        aria-label="Portal navigation"
        inert={isInert ? true : undefined}
        className={cn(
          'portal-sidebar fixed inset-y-0 left-0 z-50 flex w-64 max-w-[calc(100vw-2rem)] flex-col bg-[#0b5ea2] text-white lg:max-w-none',
          isResizing ? 'transition-none' : 'transition-[width,transform] duration-200 ease-out',
          open ? 'translate-x-0' : '-translate-x-full',
          'lg:translate-x-0',
        )}
      >
        <button
          type="button"
          onClick={onToggleDesktopCollapse}
          aria-label={desktopCollapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
          aria-controls="portal-navigation"
          aria-expanded={!desktopCollapsed}
          title={desktopCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse to icon rail (Ctrl+B)'}
          className="absolute -right-3.5 top-1/2 z-50 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border-2 border-[#0b5ea2]/30 bg-white text-[#0b5ea2] shadow-md transition-all duration-150 hover:scale-110 hover:border-[#0b5ea2] hover:bg-[#0b5ea2] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF200] dark:border-[#FFF200]/60 dark:bg-[#132a3f] dark:text-[#FFF200] dark:hover:bg-[#FFF200] dark:hover:text-[#132a3f] lg:inline-flex"
        >
          {desktopCollapsed ? <ChevronRight size={15} strokeWidth={2.5} aria-hidden="true" /> : <ChevronLeft size={15} strokeWidth={2.5} aria-hidden="true" />}
        </button>

        <div className={cn('flex h-20 items-center border-b border-white/10', isCompactRail ? 'justify-center px-2' : 'justify-between gap-2 px-4')}>
          <Brand compact={isCompactRail} />
          <button onClick={onClose} aria-label="Close navigation menu" className="min-h-11 min-w-11 shrink-0 rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white lg:hidden"><X size={18} /></button>
        </div>
        <nav
          onScroll={() => setHoveredRail(null)}
          onMouseLeave={() => setHoveredRail(null)}
          className={cn('flex-1 overflow-y-auto py-4', isCompactRail ? 'px-2' : 'px-3')}
        >
          {isCompactRail ? (
            <div className="flex flex-col items-center gap-1.5">
              {nav.map((item) => {
                const Icon = item.icon
                const showTip = (el: HTMLElement) => {
                  const rect = el.getBoundingClientRect()
                  setHoveredRail({ label: item.label, top: rect.top + rect.height / 2 })
                }
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    aria-label={item.label}
                    onMouseEnter={(e) => showTip(e.currentTarget)}
                    onFocus={(e) => showTip(e.currentTarget)}
                    onBlur={() => setHoveredRail(null)}
                    className={({ isActive }) =>
                      cn(
                        'group flex h-10 w-10 items-center justify-center rounded-[10px] transition-all duration-200 ease-out hover:scale-110 active:scale-95',
                        isActive
                          ? 'bg-[#FFF200] text-[#132a3f] shadow-[0_4px_12px_-2px_rgba(255,242,0,0.45)]'
                          : 'text-white/75 hover:bg-white/15 hover:text-white hover:shadow-sm',
                      )
                    }
                  >
                    <Icon size={18} aria-hidden="true" className="transition-transform duration-200 group-hover:scale-105" />
                  </NavLink>
                )
              })}
            </div>
          ) : role === 'librarian' ? (
            <AdminSidebarNavigation onNavigate={onClose} />
          ) : (
            nav.map((item) => {
              const Icon = item.icon
              return (
                <div key={item.to}>
                  {item.section ? <h2 className="mb-1.5 mt-4 px-3 text-[11px] font-bold uppercase tracking-[0.1em] text-white/60">{item.section}</h2> : null}
                  <NavLink onClick={onClose} to={item.to} className={({ isActive }) => cn('mb-1 flex min-h-[40px] items-center gap-3 rounded-[6px] px-3 py-2 text-sm font-medium transition-colors', isActive ? 'bg-white text-[#0b5ea2] font-semibold shadow-sm dark:bg-[#FFF200] dark:text-[#0b5ea2]' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
                    <Icon size={17} className="shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </NavLink>
                </div>
              )
            })
          )}
        </nav>
        <div className={cn('border-t border-white/10', isCompactRail ? 'flex justify-center p-2.5' : 'p-3')}>
          {isCompactRail ? (
            <button
              type="button"
              onClick={onToggleDesktopCollapse}
              title={claims?.fullName ? `${claims.fullName} — Expand sidebar` : 'Expand sidebar'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-xs font-bold text-white transition hover:bg-white/20"
            >
              {initials}
            </button>
          ) : (
            <SidebarAccountCard key={`${claims?.source}:${claims?.userId}`} identity={claims} preview={preview.enabled} />
          )}
        </div>
        {!desktopCollapsed ? (
          <SidebarResizeHandle
            side="left"
            label="Resize navigation sidebar"
            width={width}
            minWidth={LEFT_SIDEBAR_MIN_WIDTH}
            maxWidth={LEFT_SIDEBAR_MAX_WIDTH}
            defaultWidth={LEFT_SIDEBAR_DEFAULT_WIDTH}
            collapseThreshold={LEFT_SIDEBAR_COLLAPSE_THRESHOLD}
            onResize={onResize}
            onCollapse={onCollapseDesktop}
            onResizingChange={onResizingChange}
            className="hidden lg:flex"
          />
        ) : null}
        {isCompactRail && hoveredRail ? (
          <div
            key={hoveredRail.label}
            role="tooltip"
            style={{ top: `${hoveredRail.top}px` }}
            className="rail-popover-enter pointer-events-none fixed left-[82px] z-[70] whitespace-nowrap rounded-[8px] border border-white/15 bg-[#132a3f]/95 px-3 py-1.5 text-xs font-semibold tracking-tight text-white shadow-[0_10px_28px_-6px_rgba(15,23,42,0.45)] backdrop-blur-md"
          >
            <span
              aria-hidden="true"
              className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 border-b border-l border-white/15 bg-[#132a3f]"
            />
            {hoveredRail.label}
          </div>
        ) : null}
      </aside>
    </>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export function PortalLayout({ role }: { role: Role }) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [layoutPrefs, setLayoutPrefs] = useState(loadWorkspaceLayoutPrefs)
  const [isResizing, setIsResizing] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [quickActionsOpen, setQuickActionsOpen] = useState(false)
  const isStaffWorkspace = role === 'librarian' || role === 'admin' || role === 'staff'
  const isPatronWorkspace = role === 'student' || role === 'faculty'
  const { leftCollapsed, leftWidth, rightOpen: rightSidebarOpen, rightWidth } = layoutPrefs

  useEffect(() => {
    saveWorkspaceLayoutPrefs(layoutPrefs)
  }, [layoutPrefs])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'b') return
      if (isEditableTarget(event.target)) return
      const isDesktop = window.matchMedia?.('(min-width: 1024px)').matches ?? true
      if (!isDesktop) return
      event.preventDefault()
      setLayoutPrefs((current) => ({ ...current, leftCollapsed: !current.leftCollapsed }))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const [librarySchedule, setLibrarySchedule] = useState<ManagedLibrarySchedule | null>(null)
  const [clockTick, setClockTick] = useState(() => Date.now())

  useEffect(() => {
    if (!isPatronWorkspace) return
    let active = true
    const loadSchedule = () => {
      setClockTick(Date.now())
      void notificationApi
        .librarySchedule()
        .then((data) => {
          if (active) setLibrarySchedule(data)
        })
        .catch(() => {})
    }
    loadSchedule()
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') loadSchedule()
    }
    window.addEventListener('focus', loadSchedule)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sti-library-schedule-updated') : null
    if (channel) channel.onmessage = () => loadSchedule()
    const timer = window.setInterval(loadSchedule, 60_000)
    return () => {
      active = false
      window.removeEventListener('focus', loadSchedule)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
      channel?.close()
      window.clearInterval(timer)
    }
  }, [isPatronWorkspace])

  const viewOnlyReason = useMemo(
    () => (isPatronWorkspace ? getPatronLibraryClosedReason(librarySchedule, new Date(clockTick)) : null),
    [isPatronWorkspace, librarySchedule, clockTick],
  )
  const isViewOnly = Boolean(viewOnlyReason)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  const nav = navigation(role)
  const current = [...nav, { label: 'Notifications', to: `/${role}/notifications` }].find((item) => location.pathname.startsWith(item.to))
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 1024px)')
    const closeOnDesktop = () => { if (media?.matches) setSidebarOpen(false) }
    media?.addEventListener('change', closeOnDesktop)
    return () => media?.removeEventListener('change', closeOnDesktop)
  }, [])
  useEffect(() => {
    if (!sidebarOpen) return
    const previousOverflow = document.body.style.overflow
    const previousFocus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'
    const sidebar = document.getElementById('portal-navigation')
    const controls = () => [...(sidebar?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), summary') ?? [])].filter(control => control.getClientRects().length)
    controls()[0]?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false)
      if (event.key === 'Tab') {
        const items = controls()
        if (!items.length) return
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus() }
        else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus() }
      }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', keydown); previousFocus?.focus() }
  }, [sidebarOpen])
  const signOut = async () => {
    setSigningOut(true)
    setSignOutError('')
    try {
      await logout()
      setConfirmSignOut(false)
      navigate('/login', { replace: true })
    } catch {
      setSignOutError('Sign out could not be confirmed. Check your connection and try again.')
    } finally { setSigningOut(false) }
  }

  const layoutStyle = {
    '--portal-left-width': `${leftCollapsed ? 72 : leftWidth}px`,
    '--portal-left-panel-width': `${leftCollapsed ? 72 : leftWidth}px`,
    '--portal-right-width': `${isStaffWorkspace && rightSidebarOpen ? rightWidth : 0}px`,
    '--portal-right-panel-width': `${rightWidth}px`,
  } as CSSProperties
  const workspaceMaximized = leftCollapsed || (isStaffWorkspace && !rightSidebarOpen)

  return (
    <div
      data-portal={role}
      style={layoutStyle}
      className="portal-layout min-h-dvh bg-[var(--sl-bg)] text-[var(--sl-text)] transition-colors"
    >
      <Sidebar
        role={role}
        open={sidebarOpen}
        desktopCollapsed={leftCollapsed}
        width={leftWidth}
        isResizing={isResizing}
        onClose={() => setSidebarOpen(false)}
        onResize={(nextWidth) => setLayoutPrefs((current) => ({ ...current, leftWidth: nextWidth }))}
        onToggleDesktopCollapse={() => setLayoutPrefs((current) => ({ ...current, leftCollapsed: !current.leftCollapsed }))}
        onCollapseDesktop={() => setLayoutPrefs((current) => ({ ...current, leftCollapsed: true }))}
        onResizingChange={setIsResizing}
      />
      <div
        className={cn(
          'portal-main-shell',
          isResizing ? 'transition-none' : 'transition-[padding] duration-200',
        )}
        inert={sidebarOpen ? true : undefined}
      >
        <header className="sticky top-0 z-30 flex h-16 items-center border-b border-[var(--sl-border)] bg-[var(--sl-bg-elevated)]/95 px-4 backdrop-blur-md transition-colors sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
            aria-controls="portal-navigation"
            aria-expanded={sidebarOpen}
            className="mr-3 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[#0b5ea2] text-white shadow-sm transition-colors hover:bg-[#094e87] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b5ea2] lg:hidden"
          >
            <Menu size={19} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <div className="hidden sm:block"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--sl-text-muted)]">{role === 'admin' ? 'Admin workspace' : role === 'librarian' ? 'Library Admin workspace' : role === 'staff' ? 'Staff workspace' : role === 'faculty' ? 'Faculty portal' : 'Student portal'}</p><p className="mt-0.5 font-display text-sm font-semibold text-[var(--sl-text-header)]">{current?.label ?? 'STI College Ormoc ILMS'}</p></div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickActionsOpen(true)}
              aria-label="Open quick actions"
              title="Quick actions (Ctrl+K)"
              className="inline-flex h-9 items-center gap-2 rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-2.5 text-xs font-semibold text-[var(--sl-text-secondary)] transition-colors hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)]"
            >
              <Search size={15} aria-hidden="true" />
              <span className="hidden md:inline">Quick actions</span>
              <kbd className="hidden rounded border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--sl-text-muted)] sm:inline">
                Ctrl+K
              </kbd>
            </button>
            <ThemeToggle />
            <NotificationShortcut path={`/${role}/notifications`} />
            <button onClick={() => { setSignOutError(''); setConfirmSignOut(true) }} disabled={signingOut} aria-label="Sign out" title="Sign out" className="rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] p-2 text-[var(--sl-text-secondary)] transition-colors hover:bg-[var(--sl-bg-hover)] hover:text-[var(--sl-text-header)] disabled:opacity-50"><LogOut size={18} /></button>
          </div>
        </header>
        {signOutError && <p role="alert" className="m-4 rounded-[8px] p-3 text-sm">{signOutError}</p>}
        <SessionActivity />
        {isViewOnly ? (
          <div
            role="status"
            data-tone="warning"
            className="mx-4 mt-4 flex flex-col gap-3 rounded-[8px] border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-sm text-[#92400e] sm:mx-6 sm:flex-row sm:items-center lg:mx-8 dark:border-[rgba(251,191,36,0.35)] dark:bg-[rgba(180,83,9,0.26)] dark:text-[#fcd34d]"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <Lock size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-[#b45309] dark:text-[#fcd34d]" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  Library Closed — View-Only Mode ({viewOnlyReason})
                </p>
                <p className="mt-0.5 text-xs opacity-90">
                  Borrowing, reservations, check-ins, and printing transactions are disabled while the library is closed. You can continue viewing the catalog, your history, and library schedule.
                </p>
              </div>
            </div>
            <NavLink
              to={`/${role}/library-schedule`}
              className="inline-flex min-h-[34px] w-fit shrink-0 items-center gap-1.5 self-start rounded-[6px] border border-[#f59e0b]/45 bg-white px-3 text-xs font-semibold text-[#92400e] hover:bg-[#fef3c7] sm:self-center dark:border-amber-400/35 dark:bg-amber-950/60 dark:text-[#fcd34d]"
            >
              <AlertTriangle size={13} aria-hidden="true" /> View library schedule
            </NavLink>
          </div>
        ) : null}
        <main
          data-view-only={isViewOnly ? 'true' : undefined}
          className={cn(
            'portal-content mx-auto min-w-0 p-4 sm:p-6 lg:p-8',
            workspaceMaximized ? 'max-w-none' : 'max-w-[1500px]',
          )}
        >
          <Outlet />
        </main>
        {role !== 'admin' && !isViewOnly ? <AttendanceConfirmationPrompt /> : null}
        {role !== 'admin' && !isViewOnly ? <AttendanceFab role={role} /> : null}
      </div>
      {isStaffWorkspace ? (
        <AdminRightQuickSidebar
          role={role}
          open={rightSidebarOpen}
          width={rightWidth}
          onToggle={() => setLayoutPrefs((current) => ({ ...current, rightOpen: !current.rightOpen }))}
          onResize={(nextWidth) => setLayoutPrefs((current) => ({ ...current, rightWidth: nextWidth }))}
          onResizingChange={setIsResizing}
        />
      ) : null}
      <QuickActionCommandModal role={role} open={quickActionsOpen} onOpenChange={setQuickActionsOpen} />
      {confirmSignOut ? <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onKeyDown={(event) => { if (event.key === 'Escape' && !signingOut) setConfirmSignOut(false) }}><div role="alertdialog" aria-modal="true" aria-labelledby="sign-out-title" aria-describedby="sign-out-text" className="w-full max-w-md overflow-hidden rounded-[10px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] text-[var(--sl-text)] shadow-[var(--sl-shadow-l)]"><div className="px-6 py-5"><h2 id="sign-out-title" className="font-display text-lg font-semibold text-[var(--sl-text-header)]">Sign out of your library account?</h2><p id="sign-out-text" className="mt-2 text-sm text-[var(--sl-text-secondary)]">You will need to sign in again to use this portal.</p></div><div className="flex flex-wrap justify-end gap-2 border-t border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-6 py-3"><button type="button" disabled={signingOut} onClick={() => setConfirmSignOut(false)} className="min-h-[38px] rounded-[6px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] px-4 text-sm font-semibold text-[var(--sl-text-header)] hover:bg-[var(--sl-bg-hover)] disabled:opacity-50">Cancel</button><button type="button" disabled={signingOut} onClick={() => void signOut()} className="min-h-[38px] rounded-[6px] bg-[#0b5ea2] px-4 text-sm font-semibold text-white hover:bg-[#094e87] disabled:opacity-50">{signingOut ? 'Signing out…' : 'Sign out now'}</button></div></div></div> : null}
    </div>
  )
}
