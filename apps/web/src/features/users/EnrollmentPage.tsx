import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { RequiredMark, Button, FieldTooltip, NoticeBanner, PageHeader, SectionCard, StatusBadge } from '../../components/ui'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { AcademicSelect } from './AcademicSelect'
import { useAcademicOptions } from './academic-options'
import {
  enrollmentApi as studentEnrollmentApi,
  facultyEnrollmentApi,
  EnrollmentError,
  type RosterPreview,
  type RosterQueryResponse,
  type RosterRowOverride,
  type RowIssue,
  type Semester,
} from './enrollment-api'
import { RosterPreviewTable, rosterRowKey, rowHasBlockingIssue } from './RosterPreviewTable'
import { usersApi, type UserDetail } from './users-api'
import { LateEnrollment } from './LateEnrollment'
import { UnsavedGuard, confirmLeave } from '../../components/UnsavedChanges'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'
import { RefreshButton } from '../../components/RefreshButton'
import { getCurrentIdentity } from '../auth/auth-storage'
import {
  isLibraryAdminRole,
  normalizeRegistrationStatus,
  REGISTRATION_STATUS_OPTIONS,
  registrationStatusLabel,
  resolveRegistrationStatus,
  type RegistrationStatus,
} from './registration-status'

const field = 'mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-950 dark:border-slate-600 dark:bg-slate-900 dark:text-white'
const displayTime = (value: string | null) =>
  value ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(value)) : '—'
const localInput = (value: string) => new Date(+new Date(value) + 8 * 3_600_000).toISOString().slice(0, 16)
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'The action could not be completed.')
const countFormat = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-PH') : '—')

const EnrollmentContext = createContext({ role: 'Student' as 'Student' | 'Faculty', api: studentEnrollmentApi })

export function EnrollmentPage({ area = 'librarian', role = 'Student' }: { area?: 'admin' | 'librarian'; role?: 'Student' | 'Faculty' }) {
  return (
    <EnrollmentContext.Provider value={{ role, api: role === 'Faculty' ? facultyEnrollmentApi : studentEnrollmentApi }}>
      <EnrollmentContent area={area} />
    </EnrollmentContext.Provider>
  )
}

function EnrollmentContent({ area }: { area: 'admin' | 'librarian' }) {
  const { role, api: enrollmentApi } = useContext(EnrollmentContext)
  const [terms, setTerms] = useState<Semester[]>([])
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const [archive, setArchive] = useState(false)
  const [editor, setEditor] = useState<'new' | 'edit' | null>(null)
  const [lateOpen, setLateOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [effectiveCountFromRoster, setEffectiveCountFromRoster] = useState<number | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    enrollmentApi
      .overview(controller.signal)
      .then(value => {
        setTerms(value)
        setError('')
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(errorText(e))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [revision, enrollmentApi])

  const visible = terms.filter(term => (archive ? term.status === 'Ended' : term.status !== 'Ended'))
  const term = visible.find(t => Number(t.semester_id) === selected) ?? visible.find(t => t.status === 'Active') ?? visible[0]
  const hasActive = terms.some(t => t.status === 'Active')

  useEffect(() => {
    setEffectiveCountFromRoster(undefined)
  }, [term?.semester_id])

  function reload() {
    setRevision(v => v + 1)
  }

  async function transition(action: 'start' | 'end') {
    if (!term || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await enrollmentApi[action](term.semester_id)
      setNotice(
        action === 'end'
          ? 'Semester ended. Linked Student and Faculty accounts and records are saved in Semester Archive.'
          : 'Semester started. Users on the appropriate roster can register.',
      )
      if (action === 'end') setArchive(true)
      reload()
    } catch (e) {
      setError(errorText(e))
      throw e
    } finally {
      setBusy(false)
    }
  }

  const effectiveRosterTotal = term?.effective_roster_count ?? effectiveCountFromRoster

  return (
    <div className="space-y-5 text-slate-950 dark:text-white">
      <PageHeader
        eyebrow="Library Users"
        title={`${role} enrollment`}
        action={
          <Link className="rounded-xl border border-current/20 px-4 py-2 text-sm font-semibold" to={`/${area}/users`}>
            Back to Library Users
          </Link>
        }
      />
      <div className="flex flex-wrap gap-2" aria-label="Enrollment sections">
        <Button
          variant={archive ? 'secondary' : 'primary'}
          onClick={() =>
            confirmLeave(() => {
              setArchive(false)
              setEditor(null)
              setSelected(null)
              setLateOpen(false)
            })
          }
        >
          Semesters
        </Button>
        <Button
          variant={archive ? 'primary' : 'secondary'}
          onClick={() =>
            confirmLeave(() => {
              setArchive(true)
              setEditor(null)
              setSelected(null)
              setLateOpen(false)
            })
          }
        >
          Semester Archive
        </Button>
        {!archive && (
          <Button variant="secondary" onClick={() => setEditor('new')}>
            + Add Semester
          </Button>
        )}
        <RefreshButton onRefresh={reload} variant="ghost" />
      </div>
      {loading && <p role="status">Loading semesters…</p>}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" data-tone="success" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          {notice}
        </p>
      )}
      {editor && (
        <SemesterEditor
          key={editor + String(term?.semester_id)}
          term={editor === 'edit' ? term : undefined}
          onCancel={() => setEditor(null)}
          onSaved={id => {
            setEditor(null)
            setSelected(id)
            setNotice('Semester schedule saved.')
            reload()
          }}
        />
      )}
      {!loading && !error && !visible.length && (
        <SectionCard className="p-5">
          <p>{archive ? 'Ended semesters will appear here.' : 'Add a semester to set its dates and upload the registrar roster.'}</p>
        </SectionCard>
      )}
      {term && (
        <>
          <SectionCard className="space-y-4 p-5">
            <label className="block max-w-lg text-sm font-semibold">
              Choose semester
              <select
                className={field}
                value={term.semester_id}
                onChange={e => {
                  confirmLeave(() => {
                    setSelected(Number(e.target.value))
                    setEditor(null)
                    setLateOpen(false)
                  })
                }}
              >
                {visible.map(t => (
                  <option key={t.semester_id} value={t.semester_id}>
                    {t.academic_year} · {t.term_name} · {t.status}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-4 text-sm sm:grid-cols-3">
              <div>
                <p className="font-semibold">Status</p>
                <p>{term.status}</p>
              </div>
              <div>
                <p className="font-semibold">Scheduled end</p>
                <p>End of {term.end_date} (Philippine time)</p>
              </div>
              <div>
                <p className="font-semibold">{term.status === 'Ended' ? 'Ended on' : 'Earliest manual end'}</p>
                <p>
                  {displayTime(term.ended_at ?? term.manual_end_at)}
                  {term.end_kind ? ` · ${term.end_kind}` : ''}
                </p>
              </div>
            </div>
            <div className="grid gap-3 rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/50 p-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide opacity-75">Effective semester roster</p>
                <p className="mt-0.5 font-semibold tabular-nums">
                  {typeof effectiveRosterTotal === 'number'
                    ? `${effectiveRosterTotal.toLocaleString('en-PH')} imported ${role === 'Faculty' ? 'faculty' : 'students'}`
                    : 'See roster summary below'}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide opacity-75">Most recent uploaded file</p>
                {term.latest_roster ? (
                  <p className="mt-0.5 break-words">
                    {term.latest_roster.source_kind === 'LateEnrollmentForm' ? 'Entered by the library' : term.latest_roster.file_name} ·{' '}
                    {term.latest_roster.student_count.toLocaleString('en-PH')} file rows · {term.latest_roster.complete ? 'Complete' : 'Partial'}
                  </p>
                ) : (
                  <p className="mt-0.5">No roster uploaded yet.</p>
                )}
              </div>
            </div>
            {term.status === 'Draft' && (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setEditor('edit')}>
                  Edit end dates
                </Button>
                <SemesterAction action="start" disabled={busy || hasActive || !term.has_complete} onConfirm={() => transition('start')} />
                {hasActive && <p className="w-full text-sm">End the active semester before starting this one.</p>}
                {!term.has_complete && <p className="w-full text-sm">Upload the complete school roster to start this semester.</p>}
              </div>
            )}
            {term.status === 'Active' && (
              <div className="space-y-2">
                <Button onClick={() => setLateOpen(true)}>{role === 'Faculty' ? 'Add late faculty' : 'Add late students'}</Button>
                {!term.can_end && <p className="text-sm">Can be ended from {displayTime(term.manual_end_at)}. Refresh when that time arrives.</p>}
                <SemesterAction
                  action="end"
                  disabled={busy || !term.can_end}
                  count={Number(term.active_accounts)}
                  onConfirm={() => transition('end')}
                />
              </div>
            )}
          </SectionCard>
          {term.status === 'Active' && lateOpen && (
            <LateEnrollment
              key={term.semester_id}
              term={term}
              role={role}
              onSaved={() => reload()}
              onClose={() => confirmLeave(() => setLateOpen(false))}
            />
          )}
          {term.status !== 'Ended' && (
            <RosterUpload
              key={`upload-${term.semester_id}`}
              term={term}
              onSaved={message => {
                setNotice(message)
                reload()
              }}
            />
          )}
          <RosterRecords
            key={`records-${term.semester_id}`}
            term={term}
            revision={revision}
            onEffectiveTotal={setEffectiveCountFromRoster}
          />
        </>
      )}
    </div>
  )
}

function SemesterEditor({ term, onCancel, onSaved }: { term?: Semester; onCancel: () => void; onSaved: (id: number) => void }) {
  const { api: enrollmentApi } = useContext(EnrollmentContext)
  const [year, setYear] = useState(term?.academic_year ?? '')
  const [name, setName] = useState(term?.term_name ?? '1st Semester')
  const [endDate, setEndDate] = useState(term?.end_date ?? '')
  const [unlock, setUnlock] = useState(term && term.manual_end_at !== term.scheduled_end_at ? localInput(term.manual_end_at) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { ask, dialog: confirmSave } = useConfirmSave()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    ask(`${term ? 'Save' : 'Add'} ${name} ${year}.`, () => {
      void persist()
    })
  }

  async function persist() {
    setBusy(true)
    setError('')
    try {
      const data = await enrollmentApi.save({ semesterId: term?.semester_id, academicYear: year, termName: name, endDate, manualEndAt: unlock })
      onSaved(data.semesterId)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard className="p-5">
      <UnsavedGuard className="contents" cleanOnSubmit>
        <form className="space-y-4" onSubmit={submit}>
          <h2 className="text-balance text-lg font-bold">{term ? 'Edit semester dates' : 'Add semester'}</h2>
          <p className="text-pretty text-sm">Both dates lock when you start the semester. All times are Philippine time.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              School year<RequiredMark />
              <FieldTooltip label="School year help" text="Academic year format YYYY-YYYY, such as 2026-2027." />
              <input required readOnly={!!term} className={field} placeholder="2026-2027" maxLength={9} value={year} onChange={e => setYear(e.target.value)} />
            </label>
            <label className="text-sm font-semibold">
              Semester{!term ? <RequiredMark /> : null}
              <FieldTooltip label="Semester help" text="Term within the school year (1st Semester, 2nd Semester, or Summer)." />
              <select aria-required={!term} disabled={!!term} className={field} value={name} onChange={e => setName(e.target.value)}>
                <option>1st Semester</option>
                <option>2nd Semester</option>
                <option>Summer</option>
              </select>
            </label>
            <label className="text-sm font-semibold">
              Scheduled end date<RequiredMark />
              <FieldTooltip label="Scheduled end date help" text="Last day of this semester. Locks once the semester starts." />
              <input required type="date" className={field} value={endDate} onChange={e => setEndDate(e.target.value)} />
            </label>
            <label className="text-sm font-semibold">
              Earliest manual end (optional)
              <FieldTooltip label="Earliest manual end help" text="Optional earliest date and time staff may manually close the semester." />
              <input type="datetime-local" className={field} value={unlock} onChange={e => setUnlock(e.target.value)} />
              <span className="mt-1 block text-xs font-normal">Leave blank to prevent ending early.</span>
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save semester'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </UnsavedGuard>
      {confirmSave}
    </SectionCard>
  )
}

function SemesterAction({ action, disabled, count, onConfirm }: { action: 'start' | 'end'; disabled: boolean; count?: number; onConfirm: () => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = action === 'start' ? 'Start Semester' : 'End Semester'
  return (
    <>
      <Button
        disabled={disabled}
        onClick={() => {
          setError('')
          ref.current?.showModal()
        }}
      >
        {label}
      </Button>
      <dialog
        ref={ref}
        role="alertdialog"
        aria-label={label}
        onCancel={e => {
          if (busy) e.preventDefault()
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-6 text-slate-950 backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-white"
      >
        <h2 className="text-balance text-xl font-bold">{label}?</h2>
        <p className="my-4 text-pretty text-sm">
          {action === 'start'
            ? 'Students and Faculty on their uploaded rosters can register. Both end settings lock immediately.'
            : `${count ?? 0} active Student and Faculty accounts linked to this semester will be signed out and deactivated. Their records stay in Semester Archive, and outstanding returns and payments can still be processed.`}
        </p>
        {error && (
          <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => ref.current?.close()}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError('')
              void onConfirm()
                .then(() => ref.current?.close())
                .catch(e => setError(errorText(e)))
                .finally(() => setBusy(false))
            }}
          >
            {busy ? 'Saving…' : label}
          </Button>
        </div>
      </dialog>
    </>
  )
}

function RosterUpload({ term, onSaved }: { term: Semester; onSaved: (message: string) => void }) {
  const { role, api: enrollmentApi } = useContext(EnrollmentContext)
  const [file, setFile] = useState<File | null>(null)
  const [sourceDate, setSourceDate] = useState('')
  const [scope, setScope] = useState('Complete')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<RowIssue[]>([])
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<RosterPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [excludedRows, setExcludedRows] = useState<Set<string>>(() => new Set())
  const [rowOverrides, setRowOverrides] = useState<Record<string, RosterRowOverride>>({})
  const [replacementConfirmed, setReplacementConfirmed] = useState(false)
  const [retry, setRetry] = useState(0)
  const { ask, dialog: confirmSave } = useConfirmSave()

  function selectFile(next: File | null) {
    setPreview(null)
    setPreviewError('')
    setExcludedRows(new Set())
    setRowOverrides({})
    setError('')
    setIssues([])
    setFile(next)
  }

  function saveRowOverride(key: string, next: RosterRowOverride | null) {
    setRowOverrides(prev => {
      const updated = { ...prev }
      if (next === null) delete updated[key]
      else updated[key] = next
      return updated
    })
  }

  function toggleExcludeRow(key: string) {
    setExcludedRows(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const activeBlockingCount = preview
    ? preview.sheets.reduce(
        (sum, s) => sum + s.rows.filter(r => rowHasBlockingIssue(r) && !excludedRows.has(rosterRowKey(s.name, r.row))).length,
        0,
      )
    : 0
  const activeRowCount = preview
    ? preview.sheets.reduce((sum, s) => sum + s.rows.filter(r => !excludedRows.has(rosterRowKey(s.name, r.row))).length, 0)
    : 0
  const remove = () => {
    selectFile(null)
    if (input.current) input.current.value = ''
  }

  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    setPreviewError('')
    setReplacementConfirmed(false)
    enrollmentApi
      .preview(term.semester_id, file, controller.signal, { sourceDate, scope, rowOverrides })
      .then(result => {
        if (!controller.signal.aborted) setPreview(result)
      })
      .catch(err => {
        if (!controller.signal.aborted) setPreviewError(errorText(err))
      })
    return () => controller.abort()
  }, [file, term.semester_id, retry, sourceDate, scope, rowOverrides, enrollmentApi])

  function upload(e: FormEvent) {
    e.preventDefault()
    if (!file || !preview || activeBlockingCount > 0 || activeRowCount === 0 || busy || (preview.replacement?.omittedStudentIds.length && !replacementConfirmed)) return
    ask(`Import this ${scope.toLowerCase()} roster dated ${sourceDate}.`, () => {
      void sendRoster()
    })
  }

  async function sendRoster() {
    if (!file || !preview) return
    setError('')
    setIssues([])
    setBusy(true)
    try {
      const body = new FormData()
      body.set('roster', file)
      body.set('sourceDate', sourceDate)
      body.set('scope', scope)
      if (excludedRows.size > 0) body.set('excludedRows', JSON.stringify([...excludedRows]))
      if (Object.keys(rowOverrides).length > 0) body.set('rowOverrides', JSON.stringify(rowOverrides))
      if (preview.replacement) body.set('replacementToken', preview.replacement.reviewToken)
      const result = await enrollmentApi.upload(term.semester_id, body)
      onSaved(
        role === 'Student' && result.alreadyUploaded
          ? 'Roster refreshed. New QR codes are ready; old codes no longer work.'
          : result.alreadyUploaded
            ? 'This roster was already uploaded.'
            : `Roster uploaded. ${result.students} ${role} records accepted.${role === 'Student' ? ' New QR codes are ready; old codes no longer work.' : ''}${result.missingEmail ? ` ${result.missingEmail} need an Ormoc school email before registration.` : ''}`,
      )
      remove()
    } catch (e) {
      setError(errorText(e))
      if (e instanceof EnrollmentError) setIssues(e.issues)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard className="p-5">
      <UnsavedGuard className="contents" cleanOnSubmit>
        <form className="space-y-4" onSubmit={upload}>
          <h2 className="text-balance text-lg font-bold">Upload roster</h2>
          <p className="text-pretty text-sm">
            Choose the school CSV or Excel file with valid Ormoc school emails (@ormoc.sti.edu.ph or @ormoc.sti.edu). Review the recognized {role} roster below before importing.
          </p>
          <p className="text-pretty text-sm">
            A complete roster replaces only the {role} enrollment list. A partial update changes only the IDs in that file. Student and Faculty share the semester dates and close together.
          </p>
          {role === 'Student' && (
            <p className="text-pretty text-sm">Every successful upload replaces student QR codes, even when the file is unchanged. Previously saved codes stop working.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              Roster date<RequiredMark />
              <input className={field} type="date" value={sourceDate} onChange={e => setSourceDate(e.target.value)} required />
            </label>
            <label className="text-sm font-semibold">
              Roster type<RequiredMark />
              <select aria-required="true" className={field} value={scope} onChange={e => setScope(e.target.value)}>
                <option value="Complete">Complete school roster</option>
                <option value="Partial">Partial update</option>
              </select>
            </label>
          </div>
          <label className="block text-sm font-semibold">
            Roster file<RequiredMark />
            <input
              aria-required="true"
              ref={input}
              type="file"
              accept=".csv,.xlsx"
              className={field}
              disabled={busy}
              onChange={e => selectFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <SelectedFilePreview file={file} onRemove={remove} disabled={busy} display="icon" />
          {file && !preview && !previewError && (
            <p role="status" className="text-sm">
              Reading {role} roster…
            </p>
          )}
          {previewError && (
            <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300">
              <p>{previewError}</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setPreviewError('')
                  setRetry(value => value + 1)
                }}
              >
                Retry preview
              </Button>
            </div>
          )}
          {preview && (
            <RosterPreviewTable
              preview={preview}
              role={role}
              excludedRows={excludedRows}
              onToggleExcludeRow={toggleExcludeRow}
              rowOverrides={rowOverrides}
              onSaveRowOverride={saveRowOverride}
            />
          )}
          {!!preview?.replacement?.omittedStudentIds.length && (
            <div className="space-y-2 rounded-xl border border-current/30 p-3">
              <p>This complete roster would remove these late students from the effective enrollment list.</p>
              <p className="break-words">{preview.replacement.omittedStudentIds.join(', ')}</p>
              <label className="flex items-start gap-2">
                <input
                  aria-required="true"
                  type="checkbox"
                  checked={replacementConfirmed}
                  onChange={e => setReplacementConfirmed(e.target.checked)}
                />
                I reviewed these omissions and confirm the registrar replacement.<RequiredMark />
              </label>
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
              <p>{error}</p>
              {issues.length > 0 && (
                <ul className="mt-2 list-disc pl-5">
                  {issues.map(issue => (
                    <li key={issue.sheet + issue.row}>
                      {issue.sheet}, row {issue.row}: {issue.errors.join(' ')}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Button
            disabled={
              busy ||
              !preview ||
              activeBlockingCount > 0 ||
              activeRowCount === 0 ||
              Boolean(preview.replacement?.omittedStudentIds.length && !replacementConfirmed)
            }
            type="submit"
          >
            {busy ? 'Importing…' : 'Import roster'}
          </Button>
          {confirmSave}
        </form>
      </UnsavedGuard>
    </SectionCard>
  )
}

function RosterRecords({
  term,
  revision,
  onEffectiveTotal,
}: {
  term: Semester
  revision: number
  onEffectiveTotal: (value: number | undefined) => void
}) {
  const { role, api: enrollmentApi } = useContext(EnrollmentContext)
  const identityRole = getCurrentIdentity()?.role
  const isAdminAlertViewer = isLibraryAdminRole(identityRole)

  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [programFilter, setProgramFilter] = useState('')
  const [yearFilter, setYearFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => {
    if (typeof window === 'undefined') return ''
    const param = new URLSearchParams(window.location.search).get('registration_status')
    return normalizeRegistrationStatus(param) ?? ''
  })
  const [sortBy, setSortBy] = useState('id_asc')
  const [data, setData] = useState<RosterQueryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const [detail, setDetail] = useState<UserDetail | null>(null)
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailStatus, setEmailStatus] = useState('')
  const { ask: askEmail, dialog: confirmEmailDialog } = useConfirmSave()
  const requestSeq = useRef(0)

  const academicOptions = useAcademicOptions(role, {
    programs: data?.filterOptions?.programs,
    departments: data?.filterOptions?.departments,
    yearLevels: data?.filterOptions?.yearLevels,
  })
  const programChoices = role === 'Faculty' ? academicOptions.departments : academicOptions.programs
  const yearChoices = academicOptions.yearLevels

  useEffect(() => {
    const controller = new AbortController()
    const seq = ++requestSeq.current
    setLoading(true)
    setError('')

    const legacyAccountStatus =
      statusFilter === 'not_registered'
        ? 'Not registered'
        : statusFilter === 'activated'
          ? 'Registered'
          : ''

    enrollmentApi
      .roster(term.semester_id, page, query, controller.signal, {
        program: role === 'Student' ? programFilter : programFilter,
        department: role === 'Faculty' ? programFilter : undefined,
        yearLevel: role === 'Student' ? yearFilter : '',
        accountStatus: legacyAccountStatus,
        registrationStatus: statusFilter,
        sort: sortBy,
      })
      .then(value => {
        if (controller.signal.aborted || seq !== requestSeq.current) return
        setData(value)
        setError('')
        const authoritativeTotal = value.counts?.totalImported ?? value.totalImported
        onEffectiveTotal(typeof authoritativeTotal === 'number' ? authoritativeTotal : undefined)
      })
      .catch(e => {
        if (controller.signal.aborted || seq !== requestSeq.current) return
        setError(errorText(e))
      })
      .finally(() => {
        if (!controller.signal.aborted && seq === requestSeq.current) setLoading(false)
      })
    return () => controller.abort()
  }, [term.semester_id, page, query, programFilter, yearFilter, statusFilter, sortBy, revision, retryKey, role, enrollmentApi, onEffectiveTotal])

  useEffect(() => {
    if (!isAdminAlertViewer) return
    const handleFocus = () => {
      if (!document.hidden) setRetryKey(k => k + 1)
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleFocus)
    return () => {
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleFocus)
    }
  }, [isAdminAlertViewer])

  async function records(id: number) {
    setError('')
    try {
      setDetail(await usersApi.detail(id))
    } catch (e) {
      setError(errorText(e))
    }
  }

  async function runActivationEmails() {
    setEmailBusy(true)
    setError('')
    setEmailStatus('')
    try {
      const result = await enrollmentApi.sendActivationEmails(term.semester_id)
      const parts = [`${result.sent} sent`]
      if (result.failed) parts.push(`${result.failed} failed`)
      if (result.skippedNoEmail) parts.push(`${result.skippedNoEmail} skipped (no school email)`)
      setEmailStatus(result.total === 0 ? 'Every roster member already has an account.' : `Activation emails processed (${parts.join(', ')}).`)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setEmailBusy(false)
    }
  }

  const totalImported = data?.counts?.totalImported ?? data?.totalImported ?? term.effective_roster_count
  const filteredTotal = data?.counts?.filteredTotal ?? data?.filteredTotal
  const unregisteredCount = data?.counts?.unregistered
  const registeredNotActivatedCount = data?.counts?.registeredNotActivated
  const activatedCount = data?.counts?.activated
  const inconsistentCount = data?.counts?.inconsistent
  const hasFilters = Boolean(query || programFilter || yearFilter || statusFilter)

  function clearAllFilters() {
    setSearch('')
    setQuery('')
    setProgramFilter('')
    setYearFilter('')
    setStatusFilter('')
    setPage(1)
  }

  function registrationTone(status: RegistrationStatus) {
    if (status === 'activated') return 'success' as const
    if (status === 'registered_not_activated') return 'warning' as const
    return 'info' as const
  }

  return (
    <SectionCard className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-balance text-lg font-bold">{term.status === 'Ended' ? `Archived ${role} roster` : `${role} roster`}</h2>
        {term.status !== 'Ended' && (
          <Button
            variant="secondary"
            disabled={emailBusy}
            onClick={() =>
              askEmail(`Send activation emails to every imported ${role.toLowerCase()} row without a library account?`, () => {
                void runActivationEmails()
              })
            }
          >
            {emailBusy ? 'Sending activation emails…' : 'Send activation emails'}
          </Button>
        )}
      </div>

      {confirmEmailDialog}

      {isAdminAlertViewer && role === 'Student' && term.status !== 'Ended' && typeof unregisteredCount === 'number' && unregisteredCount > 0 ? (
        <NoticeBanner
          tone="warning"
          title={`${unregisteredCount.toLocaleString('en-PH')} imported ${unregisteredCount === 1 ? 'student has' : 'students have'} not registered an account`}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setStatusFilter('not_registered')
                setPage(1)
              }}
            >
              View unregistered
            </Button>
          }
        >
          {typeof registeredNotActivatedCount === 'number' && registeredNotActivatedCount > 0
            ? `An additional ${registeredNotActivatedCount.toLocaleString('en-PH')} registered but have not activated their account.`
            : 'Filter the roster to review unregistered records separately from enrollment status.'}
        </NoticeBanner>
      ) : null}

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5" aria-label="Roster counts summary">
        <div className="rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Total imported</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{countFormat(totalImported)}</p>
        </div>
        <div className="rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Matching filters</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{countFormat(filteredTotal)}</p>
        </div>
        <div className="rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Not registered</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{countFormat(unregisteredCount)}</p>
        </div>
        <div className="rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Registered (not activated)</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{countFormat(registeredNotActivatedCount)}</p>
        </div>
        <div className="rounded-xl border border-current/15 bg-[var(--sl-bg-subtle)]/45 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Activated</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums">{countFormat(activatedCount)}</p>
        </div>
      </div>

      {typeof inconsistentCount === 'number' && inconsistentCount > 0 ? (
        <NoticeBanner tone="warning">
          {inconsistentCount.toLocaleString('en-PH')} {inconsistentCount === 1 ? 'record has' : 'records have'} cross-role ID or school email conflicts and are excluded from unregistered counts.
        </NoticeBanner>
      ) : null}

      {emailStatus && (
        <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {emailStatus}
        </p>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={e => {
          e.preventDefault()
          setPage(1)
          setQuery(search.trim())
        }}
      >
        <label className="min-w-52 flex-1 text-sm font-semibold">
          Find {role}
          <input
            className={field}
            value={search}
            maxLength={100}
            onChange={e => setSearch(e.target.value)}
            placeholder={`Name or ${role === 'Faculty' ? 'Employee ID' : 'Student ID'}`}
          />
        </label>
        <label className="min-w-44 text-sm font-semibold">
          {role === 'Faculty' ? 'Department' : 'Program / strand'}
          <AcademicSelect
            ariaLabel={role === 'Faculty' ? 'Filter by department' : 'Filter by program or strand'}
            value={programFilter}
            options={programChoices}
            placeholder={role === 'Faculty' ? 'All departments' : 'All programs / strands'}
            className={field}
            onChange={value => {
              setProgramFilter(value)
              setPage(1)
            }}
          />
        </label>
        {role === 'Student' && (
          <label className="min-w-36 text-sm font-semibold">
            Year / grade level
            <select
              aria-label="Filter by year or grade level"
              className={field}
              value={yearFilter}
              onChange={e => {
                setYearFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">All year levels</option>
              {yearChoices.map(level => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="min-w-44 text-sm font-semibold">
          Registration status
          <select
            aria-label="Registration status"
            className={field}
            value={statusFilter}
            onChange={e => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
          >
            {REGISTRATION_STATUS_OPTIONS.map(opt => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-36 text-sm font-semibold">
          Sort by
          <select
            aria-label="Sort roster"
            className={field}
            value={sortBy}
            onChange={e => {
              setSortBy(e.target.value)
              setPage(1)
            }}
          >
            <option value="id_asc">ID (A–Z)</option>
            <option value="id_desc">ID (Z–A)</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            {role === 'Student' && (
              <>
                <option value="year_asc">Year level (low–high)</option>
                <option value="year_desc">Year level (high–low)</option>
              </>
            )}
          </select>
        </label>
        <Button type="submit">Search</Button>
        {hasFilters && (
          <Button type="button" variant="secondary" onClick={clearAllFilters}>
            All
          </Button>
        )}
      </form>

      {error ? (
        <NoticeBanner
          tone="error"
          action={
            <Button size="sm" variant="secondary" onClick={() => setRetryKey(k => k + 1)}>
              Retry
            </Button>
          }
        >
          {error}
        </NoticeBanner>
      ) : null}

      {loading && (
        <p role="status" className="text-sm">
          Loading {role.toLowerCase()} roster…
        </p>
      )}

      {!loading && !error && data && data.rows.length === 0 && (
        <p className="rounded-xl border border-current/15 p-5 text-sm">
          No {role} records match these filters.
        </p>
      )}

      {!error && data && data.rows.length > 0 && (
        <ul className="divide-y divide-slate-200 dark:divide-slate-700">
          {data.rows.map(row => {
            const regStatus = resolveRegistrationStatus(row)
            const unitLabel = [row.department ?? row.program, row.year_level].filter(Boolean).join(' · ') || role
            const enrollmentState = row.deactivated_at_end
              ? 'Deactivated when semester ended'
              : row.closed_status ?? (row.enrollment_status ?? (term.status === 'Ended' ? 'Semester ended' : 'Enrolled'))
            return (
              <li key={row.school_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words font-semibold">{row.student_name}</p>
                    <StatusBadge status={registrationStatusLabel(regStatus)} tone={registrationTone(regStatus)} />
                  </div>
                  <p className="text-sm tabular-nums">
                    {row.school_id} · {unitLabel}
                    {row.school_email ? ` · ${row.school_email}` : ''}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Enrollment status: <span>{enrollmentState}</span>
                  </p>
                  {row.email_mismatch && (
                    <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      School email differs from the linked account. Check with the registrar.
                    </p>
                  )}
                </div>
                {term.status === 'Ended' && row.account_id && (
                  <Button variant="secondary" onClick={() => void records(Number(row.account_id))}>
                    View saved records
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {data && (page > 1 || data.more || (data.totalPages ?? 1) > 1) && (
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={loading || page === 1} onClick={() => setPage(v => v - 1)}>
            Previous
          </Button>
          <span className="text-sm tabular-nums">
            Page {page}
            {typeof data.totalPages === 'number' && data.totalPages > 0 ? ` of ${data.totalPages}` : ''}
          </span>
          <Button variant="secondary" disabled={loading || !data.more} onClick={() => setPage(v => v + 1)}>
            Next
          </Button>
        </div>
      )}

      {detail && (
        <div className="space-y-3 rounded-xl border border-current/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-balance font-bold">Saved records · {detail.full_name}</h3>
            <Button variant="secondary" onClick={() => setDetail(null)}>
              Close records
            </Button>
          </div>
          <p className="text-sm">These are the existing account records. Returns and payments processed later are included.</p>
          {Object.entries(detail.records ?? {}).map(([key, rows]) => (
            <details key={key} className="rounded-xl border border-current/15 p-3">
              <summary className="cursor-pointer font-semibold capitalize">
                {key.replaceAll('_', ' ')} ({rows.length})
              </summary>
              {rows.map(row => (
                <dl key={row.id} className="mt-2 rounded-lg bg-slate-100 p-2 text-sm dark:bg-slate-800">
                  {Object.entries(row).map(([label, value]) => (
                    <div key={label} className="flex flex-wrap gap-x-2">
                      <dt className="capitalize">{label.replaceAll('_', ' ')}:</dt>
                      <dd className="break-words">{String(value ?? '—')}</dd>
                    </div>
                  ))}
                </dl>
              ))}
            </details>
          ))}
        </div>
      )}
    </SectionCard>
  )
}
