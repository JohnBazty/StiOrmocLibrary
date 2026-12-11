import { OwnershipTransferAction } from './OwnershipTransferAction'
import { FacultyDepartment } from './FacultyDepartment'
import { UserAccountTotals } from './UserAccountTotals'
import { ResponsiveTable } from '../../components/ResponsiveTable'
import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { RequiredMark, Button, NoticeBanner, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { getCurrentIdentity } from '../auth/auth-storage'
import { StaffAccountForm } from './StaffAccountForm'
import { SignInAccessPanel } from './SignInAccessPanel'
import {
  usersApi,
  type AccountStatus,
  type ActiveUser,
  type DirectoryUser,
  type Pagination,
  type UserDetail,
  type UserFilters,
  type UserSummary,
} from './users-api'
import { RefreshButton } from '../../components/RefreshButton'
import { AcademicSelect } from './AcademicSelect'
import { useAcademicOptions } from './academic-options'
import { isLibraryAdminRole, registrationStatusLabel, resolveRegistrationStatus } from './registration-status'

const field = 'h-10 w-full rounded-xl border border-[#0b5ea2]/20 bg-white px-3 text-sm text-[#0b5ea2] outline-none focus:border-[#0b5ea2]'
const initial: UserFilters = {
  q: '',
  role: '',
  program: '',
  yearLevel: '',
  clearance: '',
  status: 'Active',
  registrationStatus: '',
  sort: 'name_asc',
  page: 1,
  limit: 25,
}

export function AdminUsersPage() {
  const role = getCurrentIdentity()?.role
  const canManage = isLibraryAdminRole(role)
  const area = role === 'Admin' ? 'admin' : 'librarian'
  const [filters, setFilters] = useState<UserFilters>(() => ({ ...initial, status: 'Active' }))
  const [refresh, setRefresh] = useState(0)
  const [summary, setSummary] = useState<UserSummary | null>(null)
  const [programs, setPrograms] = useState<string[]>([])
  const [rows, setRows] = useState<DirectoryUser[]>([])
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 25, total: 0, total_pages: 0 })
  const [detail, setDetail] = useState<UserDetail | null>(null)
  const [nextStatus, setNextStatus] = useState<AccountStatus | null>(null)
  const [statusReason, setStatusReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [staffSetup, setStaffSetup] = useState(false)
  const directorySeq = useRef(0)

  const unregistered = filters.status === 'Not registered'
  const pendingActivation = filters.status === 'Registered (not activated)'
  const noAccountDirectoryFilter = unregistered || pendingActivation

  const academicOptions = useAcademicOptions('Student', { programs })

  useEffect(() => {
    let active = true
    const loadSummary = () => {
      void usersApi
        .summary()
        .then(value => {
          if (active) setSummary(value)
        })
        .catch(cause => {
          if (active) setError(cause instanceof Error ? cause.message : 'Unable to load Library Users.')
        })
    }
    loadSummary()
    if (!canManage) return () => { active = false }
    const handleFocus = () => {
      if (!document.hidden) loadSummary()
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleFocus)
    return () => {
      active = false
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleFocus)
    }
  }, [refresh, canManage])

  useEffect(() => {
    let active = true
    void usersApi
      .programs(unregistered ? 'Not registered' : '')
      .then(value => {
        if (active) setPrograms(value)
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load programs.')
      })
    return () => {
      active = false
    }
  }, [unregistered, refresh])

  useEffect(() => {
    const controller = new AbortController()
    const seq = ++directorySeq.current
    setLoading(true)
    setRows([])
    void usersApi
      .directory(filters, controller.signal)
      .then(result => {
        if (controller.signal.aborted || seq !== directorySeq.current) return
        setRows(result.rows)
        setPagination(result.pagination)
        setError('')
      })
      .catch(cause => {
        if (controller.signal.aborted || seq !== directorySeq.current) return
        setError(cause instanceof Error ? cause.message : 'Unable to load Library Users.')
      })
      .finally(() => {
        if (!controller.signal.aborted && seq === directorySeq.current) setLoading(false)
      })
    return () => controller.abort()
  }, [filters, refresh])

  const update = (change: Partial<UserFilters>) => setFilters(current => ({ ...current, ...change, page: change.page ?? 1 }))

  async function open(row: ActiveUser) {
    setError('')
    setNotice('')
    setNextStatus(null)
    setStatusReason('')
    try {
      const user = await usersApi.detail(row.id)
      setDetail(user)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open account.')
    }
  }

  async function reloadDetail(id: number) {
    setDetail(await usersApi.detail(id))
    setRefresh(value => value + 1)
  }

  async function saveStatus() {
    if (!detail || !nextStatus) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await usersApi.changeStatus(detail.id, nextStatus, statusReason)
      await reloadDetail(detail.id)
      setNextStatus(null)
      setStatusReason('')
      setNotice(`Account ${nextStatus.toLowerCase()}. Existing sign-ins have been invalidated.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account status update failed.')
    } finally {
      setSaving(false)
    }
  }

  const unregisteredStudentsCount = summary?.unregistered_students ?? 0
  const registeredNotActivatedCount = summary?.registered_not_activated_students ?? 0

  return (
    <>
      <PageHeader
        eyebrow="Library Users"
        title="Library Users"
        action={
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <a
                href={`/${area}/users/enrollment`}
                className="inline-flex items-center rounded-xl border border-current/20 px-4 py-2 text-sm font-semibold"
              >
                Student enrollment
              </a>
            )}
            {canManage && (
              <a
                href={`/${area}/users/faculty-enrollment`}
                className="inline-flex items-center rounded-xl border border-current/20 px-4 py-2 text-sm font-semibold"
              >
                Faculty enrollment
              </a>
            )}
            {role === 'Librarian' && <OwnershipTransferAction />}
            {canManage && (
              <Button
                onClick={() => {
                  setNotice('')
                  setStaffSetup(true)
                }}
              >
                Set up Staff account
              </Button>
            )}
            <RefreshButton onRefresh={() => setRefresh(value => value + 1)} variant="secondary" />
          </div>
        }
      />

      {canManage && unregisteredStudentsCount > 0 ? (
        <NoticeBanner
          tone="warning"
          title={`${unregisteredStudentsCount.toLocaleString('en-PH')} imported ${unregisteredStudentsCount === 1 ? 'student has' : 'students have'} not registered an account`}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  update({
                    status: 'Not registered',
                    registrationStatus: 'not_registered',
                    role: '',
                    program: '',
                    yearLevel: '',
                    clearance: '',
                  })
                }
              >
                View unregistered students
              </Button>
              <a
                href={`/${area}/users/enrollment?registration_status=not_registered`}
                className="inline-flex min-h-8 items-center rounded-[6px] border border-current/25 px-2.5 text-xs font-semibold hover:bg-black/5"
              >
                Open roster
              </a>
            </div>
          }
        >
          {registeredNotActivatedCount > 0
            ? `${registeredNotActivatedCount.toLocaleString('en-PH')} additional students are registered but not yet activated. Review registration status separately from enrollment status.`
            : 'Filter the Library Users directory below to inspect unregistered students from the current roster.'}
        </NoticeBanner>
      ) : null}

      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-[#FFF200] p-3 text-sm font-bold text-[#0b5ea2]">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 rounded-xl border border-[#0b5ea2]/20 p-3 text-sm font-bold text-[#0b5ea2]">
          {notice}
        </p>
      )}
      {staffSetup && (
        <StaffAccountForm
          onClose={() => setStaffSetup(false)}
          onCreated={schoolId => {
            setStaffSetup(false)
            setNotice(`Staff account ${schoolId} created. The staff member can select Set or reset Staff password on the personnel login page.`)
            setRefresh(value => value + 1)
          }}
        />
      )}
      <UserAccountTotals refreshKey={refresh} accounts={summary} />
      <SectionCard className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-7">
          <label className={`${field} flex items-center gap-2`}>
            <Search size={15} />
            <input
              aria-label="Search Library Users"
              className="w-full outline-none"
              placeholder="Name, ID, or email"
              value={filters.q}
              onChange={event => update({ q: event.target.value })}
            />
          </label>
          <select
            aria-label="Account status"
            className={field}
            value={filters.status}
            onChange={event => {
              const status = event.target.value
              const registrationStatus =
                status === 'Not registered'
                  ? 'not_registered'
                  : status === 'Registered (not activated)'
                    ? 'registered_not_activated'
                    : ''
              update(
                status === 'Not registered' || status === 'Registered (not activated)' || noAccountDirectoryFilter
                  ? { status, registrationStatus, role: '', program: '', yearLevel: '', clearance: '' }
                  : { status, registrationStatus },
              )
            }}
          >
            <option>Active</option>
            <option value="">All statuses</option>
            <option>Not registered</option>
            <option>Registered (not activated)</option>
            <option>Deactivated</option>
            <option>Archived</option>
          </select>
          <select
            aria-label="User role"
            className={field}
            disabled={noAccountDirectoryFilter}
            value={unregistered ? 'Student' : filters.role}
            onChange={event => update({ role: event.target.value })}
          >
            <option value="">All roles</option>
            {['Student', 'Faculty', 'Librarian', 'Staff', 'Admin'].map(r => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <AcademicSelect
            ariaLabel="Program or strand"
            value={filters.program}
            options={academicOptions.programs}
            placeholder="All programs / strands"
            className={field}
            onChange={program => update({ program })}
          />
          <select
            aria-label="Year level"
            className={field}
            value={filters.yearLevel}
            onChange={event => update({ yearLevel: event.target.value })}
          >
            <option value="">All year levels</option>
            {academicOptions.yearLevels.map(level => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
          <select
            aria-label="Clearance"
            className={field}
            disabled={noAccountDirectoryFilter}
            value={filters.clearance}
            onChange={event => update({ clearance: event.target.value })}
          >
            <option value="">{noAccountDirectoryFilter ? 'Clearance does not apply' : 'All clearance states'}</option>
            <option>Cleared</option>
            <option>Not Cleared</option>
          </select>
          <select
            aria-label="Sort users"
            className={field}
            value={filters.sort}
            onChange={event => update({ sort: event.target.value })}
          >
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            <option value="id_asc">ID (A–Z)</option>
            <option value="id_desc">ID (Z–A)</option>
            <option value="year_asc">Year level (low–high)</option>
            <option value="year_desc">Year level (high–low)</option>
          </select>
        </div>
      </SectionCard>
      <SectionCard>
        <div className="border-b border-[#0b5ea2]/15 p-5">
          <h2 className="font-bold text-[#0b5ea2]">
            {unregistered
              ? 'Students without accounts'
              : pendingActivation
                ? 'Registered students awaiting activation'
                : 'Library Users directory'}
          </h2>
          <p className="text-xs text-[#0b5ea2]/65">
            {loading
              ? 'Loading…'
              : unregistered
                ? `${pagination.total.toLocaleString('en-PH')} matching students from the most recently imported open semester`
                : `${pagination.total.toLocaleString('en-PH')} matching records · Profile details are edited by account owners`}
          </p>
        </div>
        <ResponsiveTable>
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-[#0b5ea2] text-white">
              <tr>
                {['User', 'Student / Employee ID', 'Role', 'Program / unit', 'Year / level', 'Clearance', 'Registration / Status', 'Action'].map(
                  label => (
                    <th key={label} className="px-5 py-3 text-xs">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-[#0b5ea2]">
                    Loading Library Users…
                  </td>
                </tr>
              ) : error && rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-[#b42318]">
                    Unable to load Library Users right now. Use Refresh to retry.
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-[#0b5ea2]">
                    {unregistered
                      ? 'No unregistered students match these filters.'
                      : pendingActivation
                        ? 'No registered-but-unactivated users match these filters.'
                        : 'No Library Users match these filters.'}
                  </td>
                </tr>
              ) : (
                rows.map(user => {
                  const regStatus = resolveRegistrationStatus(user)
                  return (
                    <tr key={user.school_id} className="border-b border-[#0b5ea2]/10 text-[#0b5ea2]">
                      <td className="px-5 py-4">
                        <b>{user.full_name}</b>
                        <p className="text-xs opacity-70">{user.email}</p>
                      </td>
                      <td className="px-5 py-4 font-mono text-xs">{user.school_id}</td>
                      <td className="px-5 py-4">{user.role}</td>
                      <td className="px-5 py-4">{user.program}</td>
                      <td className="px-5 py-4">{user.year_or_unit}</td>
                      <td className="px-5 py-4">{user.clearance_status}</td>
                      <td className="px-5 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            status={registrationStatusLabel(regStatus)}
                            tone={regStatus === 'activated' ? 'success' : regStatus === 'registered_not_activated' ? 'warning' : 'info'}
                          />
                          <span className="text-[11px] font-medium text-[#0b5ea2]/75">
                            Account: {user.account_status}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        {user.id === null ? (
                          <span className="text-xs">Account not created</span>
                        ) : (
                          <button className="font-bold underline" onClick={() => void open(user)}>
                            View record
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </ResponsiveTable>
        <div className="flex justify-end gap-2 p-4">
          <Button variant="secondary" disabled={filters.page <= 1} onClick={() => update({ page: filters.page - 1 })}>
            Previous
          </Button>
          <span className="self-center text-xs font-bold text-[#0b5ea2]">
            Page {pagination.page} of {Math.max(1, pagination.total_pages)}
          </span>
          <Button
            variant="secondary"
            disabled={filters.page >= pagination.total_pages}
            onClick={() => update({ page: filters.page + 1 })}
          >
            Next
          </Button>
        </div>
      </SectionCard>
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b5ea2]/75 p-4">
          <div role="dialog" aria-modal="true" aria-label="Account record" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 text-[#0b5ea2]">
            <div className="flex justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase">
                  {detail.role} account · {detail.account_status}
                </p>
                <h2 className="text-2xl font-black">{detail.full_name}</h2>
                <p className="text-sm">{detail.school_id}</p>
              </div>
              <button aria-label="Close account record" onClick={() => setDetail(null)}>
                <X />
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-4 rounded-xl bg-[#FFF200] p-3 text-sm font-bold">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="mt-4 rounded-xl border border-[#0b5ea2]/20 p-3 text-sm font-bold">
                {notice}
              </p>
            )}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <h3 className="sm:col-span-2 font-bold">Profile details</h3>
              {(
                [
                  ['School email', detail.email],
                  ['First name', detail.first_name],
                  ['Last name', detail.last_name],
                  ['Program / strand', detail.program_strand],
                  ['Year / grade level', detail.year_grade_level],
                ] as const
              ).map(([label, value]) => (
                <p key={label} className="rounded-xl border border-[#0b5ea2]/15 p-3 text-sm">
                  <span className="block text-xs opacity-70">{label}</span>
                  {value || '—'}
                </p>
              ))}
            </div>
            {role === 'Librarian' && detail.role === 'Faculty' && <FacultyDepartment key={detail.id} accountId={detail.id} />}
            {canManage && detail.role !== 'Admin' ? (
              <>
                <div className="mt-6 border-t border-[#0b5ea2]/15 pt-5">
                  <h3 className="font-bold">Account status</h3>
                  <p className="mt-1 text-sm">
                    Deactivating prevents sign-in. Find this account in Library Users by selecting Deactivated under Account status. All records remain available here.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(detail.account_status === 'Active' ? ['Deactivated'] : ['Active']).map(status => (
                      <button
                        key={status}
                        onClick={() => {
                          setNextStatus(status as AccountStatus)
                          setStatusReason('')
                        }}
                        className="rounded-xl border border-[#0b5ea2] px-3 py-2 text-sm font-bold"
                      >
                        {status === 'Active' ? 'Reactivate' : 'Deactivate'}
                      </button>
                    ))}
                  </div>
                  {nextStatus && (
                    <div className="mt-4 rounded-xl border border-[#0b5ea2]/20 p-4">
                      <p className="font-bold">Confirm {nextStatus.toLowerCase()} status</p>
                      <label className="mt-2 block text-xs font-bold">
                        Audit reason<RequiredMark />
                        <input
                          aria-required="true"
                          className={`${field} mt-1`}
                          value={statusReason}
                          onChange={event => setStatusReason(event.target.value)}
                          placeholder="Why is this status changing?"
                        />
                      </label>
                      <div className="mt-3 flex gap-2">
                        <Button disabled={saving || statusReason.trim().length < 3} onClick={() => void saveStatus()}>
                          Confirm
                        </Button>
                        <Button variant="secondary" onClick={() => setNextStatus(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                {detail.id !== getCurrentIdentity()?.userId && (
                  <SignInAccessPanel key={detail.id} accountId={detail.id} onChanged={() => void reloadDetail(detail.id).catch(() => undefined)} />
                )}
              </>
            ) : (
              <p className="mt-5 text-sm">This account is view-only here. Account owners edit their own profile details.</p>
            )}
            <div className="mt-6 border-t border-[#0b5ea2]/15 pt-5">
              <h3 className="font-bold">Account records</h3>
              <p className="mt-1 text-xs opacity-70">Open a section to review its retained history.</p>
              {Object.entries(detail.records ?? {}).map(([kind, records]) => (
                <details key={kind} className="mt-3 rounded-xl border border-[#0b5ea2]/15 p-3">
                  <summary className="cursor-pointer font-bold capitalize">
                    {kind.replaceAll('_', ' ')} ({records.length})
                  </summary>
                  {records.length ? (
                    <div className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                      {records.map(record => (
                        <div key={record.id} className="rounded-lg bg-[#0b5ea2]/5 p-2 text-xs">
                          {Object.entries(record).map(([key, value]) => (
                            <p key={key}>
                              <b className="capitalize">{key.replaceAll('_', ' ')}:</b> {value == null ? '—' : String(value)}
                            </p>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs opacity-70">No records.</p>
                  )}
                </details>
              ))}
            </div>
            <div className="mt-6 border-t border-[#0b5ea2]/15 pt-5">
              <h3 className="font-bold">Change history</h3>
              {detail.events.length ? (
                <div className="mt-2 space-y-2">
                  {detail.events.map(event => (
                    <p key={event.id} className="rounded-xl border border-[#0b5ea2]/15 p-3 text-sm">
                      <b>{event.action}</b> · {new Date(event.created_at).toLocaleString()} · {event.actor_school_id}
                      <br />
                      {event.reason}
                      {event.changed_fields ? ` · Fields: ${event.changed_fields}` : ''}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-sm opacity-70">No management changes recorded yet.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
