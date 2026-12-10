import { useState } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { fetchAdminNotifications, type AdminNotice as Notice } from './admin-notifications-api'
import { UserRound } from 'lucide-react'

import { Link } from 'react-router-dom'
import { Button, PageHeader, SectionCard } from '../../components/ui'
import { RefreshButton } from '../../components/RefreshButton'

const PAGE_SIZE = 10
const date = (value: string) => new Date(value).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })

function NoticeCard({ notice }: { notice: Notice }) {
  return <li className="flex flex-wrap items-start gap-4 border-b border-[#0b5ea2]/10 p-5 last:border-b-0 dark:border-white/10">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0b5ea2]/10 text-[#0b5ea2] dark:bg-white/10 dark:text-white"><UserRound size={20} /></span>
    <div className="min-w-0 flex-1">
      <p className="font-bold text-[#0b5ea2] dark:text-white">{notice.title}</p>
      <p className="mt-1 text-sm text-[#0b5ea2]/70 dark:text-white/70">{notice.body}</p>
      <p className="mt-2 text-xs text-[#0b5ea2]/50 dark:text-white/50">{date(notice.createdAt)}</p>
    </div>
    <Link to={notice.actionPath} className="rounded-xl border border-[#0b5ea2]/20 px-4 py-2 text-sm font-bold text-[#0b5ea2] hover:bg-[#0b5ea2]/5 dark:border-white/20 dark:text-white dark:hover:bg-white/10">{notice.kind === 'lost' ? 'Review lost report' : 'View users'}</Link>
  </li>
}

export function AdminNotificationsPage() {
  const query=useLiveQuery('admin-notifications',fetchAdminNotifications)
  const [page, setPage] = useState(1)
  const inbox=query.data,error=query.error?.message??'',loading=query.loading,load=query.refresh
  const activity = inbox?.activity ?? []
  const total = activity.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = activity.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  return <>
    <PageHeader eyebrow="Accounts" title="Admin notifications" description="Lost-book reports, staff account setup, and account changes." action={<RefreshButton onRefresh={() => load()} variant="secondary" disabled={loading} />} />
    {error ? <p role="alert" className="mb-5 rounded-xl bg-[#FFF200] p-4 font-bold text-[#0b5ea2]">{error}</p> : null}
    {!inbox && loading ? <p role="status" className="rounded-xl border border-[#0b5ea2]/15 p-5 text-sm text-[#0b5ea2]/70 dark:border-white/15 dark:text-white/70">Loading Admin notifications…</p> : null}
    {inbox ? <>
    <SectionCard className="overflow-hidden">
      <div className="border-b border-[#0b5ea2]/10 px-5 py-4 dark:border-white/10"><h2 className="font-display text-lg font-bold">Recent account activity</h2><p className="text-xs opacity-65">Profile edits and account status changes remain in account history.</p></div>
      {pageItems.length ? <ul>{pageItems.map(notice => <NoticeCard key={notice.id} notice={notice} />)}</ul> : <p className="p-6 text-sm text-[#0b5ea2]/65 dark:text-white/65">No recent account changes.</p>}
      {totalPages > 1 ? (
        <nav aria-label="Account activity pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-border)] px-5 py-3 text-xs">
          <span className="tabular-nums text-[var(--sl-text-secondary)]">
            Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} of {total} item{total === 1 ? '' : 's'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={currentPage <= 1} onClick={() => setPage(current => Math.max(1, current - 1))}>
              Previous
            </Button>
            <span className="tabular-nums text-[var(--sl-text-secondary)]">
              Page {currentPage} of {totalPages}
            </span>
            <Button variant="secondary" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(current => Math.min(totalPages, current + 1))}>
              Next
            </Button>
          </div>
        </nav>
      ) : null}
    </SectionCard>
    </> : null}
  </>
}
