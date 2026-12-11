import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RequiredMark, Button, SectionCard } from '../../components/ui'
import { SelectedFilePreview } from '../../components/SelectedFilePreview'
import { UnsavedGuard } from '../../components/UnsavedChanges'
import {
  isOrmocSchoolEmail,
  isValidFacultyId,
  ORMOC_EMAIL_HINT,
  stripNonDigits,
  STUDENT_ID_NUMERIC_HINT,
} from '../../lib/campus-validation'
import { AcademicSelect } from './AcademicSelect'
import { filterYearLevelsForProgram, useAcademicOptions } from './academic-options'
import {
  enrollmentApi as studentEnrollmentApi,
  facultyEnrollmentApi,
  type LateReview,
  type LateResult,
  type Semester,
} from './enrollment-api'
import { FacultyIdInput } from './FacultyIdInput'
import { RosterPreviewTable, rowHasEmailValidationError } from './RosterPreviewTable'

const field = 'mt-1 block min-h-11 w-full rounded-xl border border-current/30 bg-white p-2 text-[#003399] dark:bg-slate-900 dark:text-white'
const emptyEntry = { schoolId: '', firstName: '', lastName: '', program: '', yearLevel: '', email: '' }

export function LateEnrollment({
  term,
  role = 'Student',
  onSaved,
  onClose,
}: {
  term: Semester
  role?: 'Student' | 'Faculty'
  onSaved: () => void
  onClose: () => void
}) {
  const isFaculty = role === 'Faculty'
  const api = isFaculty ? facultyEnrollmentApi : studentEnrollmentApi
  const [mode, setMode] = useState('one')
  const [entry, setEntry] = useState(emptyEntry)
  const [sourceDate, setSourceDate] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [review, setReview] = useState<LateReview | null>(null)
  const [result, setResult] = useState<LateResult | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [idNotice, setIdNotice] = useState('')
  const feedback = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { programs, collegePrograms = [], strands = [], departments, yearLevels } = useAcademicOptions(role)
  const validYearLevels = filterYearLevelsForProgram(entry.program, collegePrograms, strands, yearLevels)

  useEffect(() => {
    if (error || review || result) feedback.current?.focus()
  }, [error, review, result])

  function changed() {
    setReview(null)
    setConfirmed(false)
    setError('')
  }

  function payload(save: boolean) {
    if (mode === 'one') return { ...entry, sourceDate, ...(save ? { reviewToken: review?.reviewToken, confirmed } : {}) }
    const body = new FormData()
    if (file) body.set('roster', file)
    body.set('sourceDate', sourceDate)
    if (save) {
      body.set('reviewToken', review?.reviewToken ?? '')
      body.set('confirmed', String(confirmed))
    }
    return body
  }

  const emailInvalid = !entry.email.trim() || !isOrmocSchoolEmail(entry.email)
  const facultyIdInvalid = isFaculty && !isValidFacultyId(entry.schoolId)
  const reviewHasBlockingErrors = review
    ? review.errorCount > 0 || review.sheets.some(sheet => sheet.rows.some(row => rowHasEmailValidationError(row)))
    : false

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!review && mode === 'one') {
      if (facultyIdInvalid) {
        setError('Enter a valid Faculty ID (OMC followed by letters or digits, e.g., OMC12345).')
        return
      }
      if (emailInvalid) {
        setError(`Ormoc school email is required. ${ORMOC_EMAIL_HINT}`)
        return
      }
    }
    setBusy(true)
    setError('')
    try {
      if (!review) setReview(await api.lateReview(term.semester_id, payload(false)))
      else if (confirmed && !reviewHasBlockingErrors && review.added > 0) {
        setResult(await api.lateSave(term.semester_id, payload(true)))
        setReview(null)
        setFile(null)
        if (picker.current) picker.current.value = ''
        onSaved()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The addition could not be saved.')
      setReview(null)
      setConfirmed(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard className="p-5">
      <UnsavedGuard resetKey={result} dirty={Boolean(file) && !result}>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">{isFaculty ? 'Add late faculty' : 'Add late students'}</h2>
            <Button variant="secondary" disabled={busy} onClick={onClose}>
              Close additions
            </Button>
          </div>
          <p>
            {term.academic_year} · {term.term_name} · Ends {term.end_date} (Philippine time)
          </p>
          {result ? (
            <>
              <div ref={feedback} tabIndex={-1} role="status" data-tone="success">
                <p>
                  {result.added} {isFaculty ? 'faculty' : 'students'} added. {result.alreadyListed} already on this
                  semester roster.
                </p>
                {result.missingEmail > 0 && (
                  <p>School email needed for account setup · {result.missingEmailStudentIds.join(', ')}</p>
                )}
              </div>
              <Button
                onClick={() => {
                  setResult(null)
                  setEntry(emptyEntry)
                  setSourceDate('')
                  setConfirmed(false)
                  setIdNotice('')
                }}
              >
                {isFaculty ? 'Add another faculty member' : 'Add another student'}
              </Button>
            </>
          ) : (
            <>
              <fieldset disabled={busy} className="space-y-4">
                <legend className="sr-only">{isFaculty ? 'Late faculty details' : 'Late student details'}</legend>
                <label className="block">
                  Entry method
                  <select
                    className={field}
                    value={mode}
                    onChange={e => {
                      setMode(e.target.value)
                      changed()
                    }}
                  >
                    <option value="one">{isFaculty ? 'Enter one faculty member' : 'Enter one student'}</option>
                    <option value="file">Upload a list</option>
                  </select>
                </label>
                <label className="block">
                  Registrar confirmation date<RequiredMark />
                  <input
                    required
                    className={field}
                    type="date"
                    value={sourceDate}
                    onChange={e => {
                      setSourceDate(e.target.value)
                      changed()
                    }}
                  />
                </label>
                {mode === 'one' ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {isFaculty ? (
                      <FacultyIdInput
                        label="Employee ID"
                        value={entry.schoolId}
                        disabled={busy}
                        onChange={next => {
                          setEntry({ ...entry, schoolId: next })
                          changed()
                        }}
                      />
                    ) : (
                      <label className="block text-sm font-semibold">
                        Student ID<RequiredMark />
                        <input
                          required
                          aria-required="true"
                          type="text"
                          inputMode="numeric"
                          maxLength={15}
                          className={field}
                          value={entry.schoolId}
                          onChange={e => {
                            const digits = stripNonDigits(e.target.value)
                            setIdNotice(digits !== e.target.value ? STUDENT_ID_NUMERIC_HINT : '')
                            setEntry({ ...entry, schoolId: digits })
                            changed()
                          }}
                        />
                        {idNotice ? (
                          <span role="status" className="mt-1 block text-xs text-red-700 dark:text-red-300">
                            {idNotice}
                          </span>
                        ) : null}
                      </label>
                    )}

                    <label className="block text-sm font-semibold">
                      First name<RequiredMark />
                      <input
                        required
                        aria-required="true"
                        type="text"
                        maxLength={100}
                        className={field}
                        value={entry.firstName}
                        onChange={e => {
                          setEntry({ ...entry, firstName: e.target.value })
                          changed()
                        }}
                      />
                    </label>

                    <label className="block text-sm font-semibold">
                      Last name<RequiredMark />
                      <input
                        required
                        aria-required="true"
                        type="text"
                        maxLength={100}
                        className={field}
                        value={entry.lastName}
                        onChange={e => {
                          setEntry({ ...entry, lastName: e.target.value })
                          changed()
                        }}
                      />
                    </label>

                    <label className="block text-sm font-semibold">
                      {isFaculty ? 'Department' : 'Program or strand'}<RequiredMark />
                      <AcademicSelect
                        required
                        allowCustom={isFaculty}
                        ariaLabel={isFaculty ? 'Department' : 'Program or strand'}
                        value={entry.program}
                        options={isFaculty ? departments : programs}
                        placeholder={isFaculty ? 'Select or enter department' : 'Select program or strand'}
                        className={field}
                        onChange={value => {
                          const nextYears = isFaculty
                            ? yearLevels
                            : filterYearLevelsForProgram(value, collegePrograms, strands, yearLevels)
                          const keepYear = !entry.yearLevel || nextYears.includes(entry.yearLevel)
                          setEntry({ ...entry, program: value, yearLevel: keepYear ? entry.yearLevel : '' })
                          changed()
                        }}
                      />
                    </label>

                    {!isFaculty ? (
                      <label className="block text-sm font-semibold">
                        Year or grade level<RequiredMark />
                        <AcademicSelect
                          required
                          ariaLabel="Year or grade level"
                          value={entry.yearLevel}
                          options={validYearLevels}
                          placeholder="Select year or grade level"
                          className={field}
                          onChange={value => {
                            setEntry({ ...entry, yearLevel: value })
                            changed()
                          }}
                        />
                      </label>
                    ) : null}

                    <label className="block text-sm font-semibold">
                      Ormoc school email<RequiredMark />
                      <input
                        required
                        aria-required="true"
                        type="email"
                        maxLength={191}
                        placeholder="name@ormoc.sti.edu.ph"
                        aria-invalid={entry.email.trim().length > 0 && !isOrmocSchoolEmail(entry.email) ? true : undefined}
                        className={field}
                        value={entry.email}
                        onChange={e => {
                          setEntry({ ...entry, email: e.target.value })
                          changed()
                        }}
                      />
                      {entry.email.trim() && !isOrmocSchoolEmail(entry.email) ? (
                        <span role="alert" className="mt-1 block text-xs text-red-700 dark:text-red-300">
                          {ORMOC_EMAIL_HINT}
                        </span>
                      ) : null}
                    </label>
                  </div>
                ) : (
                  <>
                    <label className="block">
                      {isFaculty ? 'Late faculty list' : 'Late student list'}<RequiredMark />
                      <input
                        ref={picker}
                        type="file"
                        required
                        accept=".csv,.xlsx"
                        className={field}
                        onChange={e => {
                          setFile(e.target.files?.[0] ?? null)
                          changed()
                        }}
                      />
                    </label>
                    <SelectedFilePreview
                      file={file}
                      disabled={busy}
                      display="icon"
                      onRemove={() => {
                        setFile(null)
                        if (picker.current) picker.current.value = ''
                        changed()
                      }}
                    />
                  </>
                )}
              </fieldset>
              <div ref={feedback} tabIndex={-1}>
                {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-900">{error}</p>}
                {review && (
                  <>
                    <p>
                      {review.added} {isFaculty ? 'faculty' : 'students'} to add. {review.alreadyListed} already on this
                      semester roster.
                    </p>
                    <RosterPreviewTable preview={review} role={role} />
                    <p>
                      First-time {isFaculty ? 'faculty members' : 'students'} use Activate account and verify their
                      school email. Returning {isFaculty ? 'faculty members' : 'students'} sign in with their existing
                      account.
                    </p>
                    {review.added > 0 && !reviewHasBlockingErrors && (
                      <label className="mt-3 flex items-start gap-2">
                        <input
                          aria-required="true"
                          type="checkbox"
                          checked={confirmed}
                          disabled={busy}
                          onChange={e => setConfirmed(e.target.checked)}
                        />
                        <span>
                          {isFaculty
                            ? 'I confirm the registrar has listed these faculty members in this semester.'
                            : 'I confirm the registrar has enrolled these students in this semester.'}<RequiredMark />
                        </span>
                      </label>
                    )}
                  </>
                )}
              </div>
              {review ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" disabled={busy} onClick={changed}>
                    Edit additions
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy || reviewHasBlockingErrors || review.added === 0 || !confirmed}
                  >
                    {busy ? 'Saving…' : isFaculty ? 'Confirm and add faculty' : 'Confirm and add students'}
                  </Button>
                </div>
              ) : (
                <Button type="submit" disabled={busy || !sourceDate || (mode === 'file' && !file)}>
                  {busy ? 'Reviewing…' : 'Review additions'}
                </Button>
              )}
            </>
          )}
        </form>
      </UnsavedGuard>
    </SectionCard>
  )
}
