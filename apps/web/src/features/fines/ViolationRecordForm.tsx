import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, FormField, NoticeBanner, SectionCard } from '../../components/ui'
import { idLabel } from '../../lib/id-label'
import { ViolationProgress, recordButtonLabel } from './ViolationProgress'
import {
  STUDENT_LEVELS,
  violationCategoriesApi,
  type ViolationCategory,
} from './violation-categories-api'
import {
  adminViolationsBase,
  ViolationRequestError,
  violationRequest,
  violationsApi,
  type Standing,
  type ViolationPersonMatch,
} from './violations-api'

const LOOKUP_DELAY_MS = 250
const ADD_CATEGORY_OPTION = '__add_new__'
const peso = (value: number) => `PHP ${value.toFixed(2)}`
const manilaNow = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
const toInstant = (local: string) => new Date(`${local}:00+08:00`)

/** `key` names the person and category the answer belongs to. */
type Lookup =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; key: string; standing: Standing }
  | { state: 'error'; message: string }

export function ViolationRecordForm({
  categories,
  canAddCategory = false,
  onCategoryAdded,
  onSaved,
  onCancel,
}: {
  /** Active categories only; retired ones cannot take new records. */
  categories: string[]
  canAddCategory?: boolean
  onCategoryAdded?: (created: ViolationCategory) => void
  onSaved: (message: string) => void
  onCancel: () => void
}) {
  const [schoolId, setSchoolId] = useState('')
  const [studentName, setStudentName] = useState('')
  const [selectedPerson, setSelectedPerson] = useState<ViolationPersonMatch | null>(null)
  const [searchSource, setSearchSource] = useState<'id' | 'name' | null>(null)
  const [matches, setMatches] = useState<ViolationPersonMatch[]>([])
  const [searchingPeople, setSearchingPeople] = useState(false)

  const [category, setCategory] = useState('')
  const [addingCategory, setAddingCategory] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryFine, setNewCategoryFine] = useState('100.00')
  const [categoryBusy, setCategoryBusy] = useState(false)
  const [categoryMessage, setCategoryMessage] = useState('')

  const [incidentAt, setIncidentAt] = useState(manilaNow)
  const [location, setLocation] = useState('Library')
  const [details, setDetails] = useState('')
  const [touched, setTouched] = useState(false)
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const attempt = useRef({ payload: '', key: '' })
  const sequence = useRef(0)
  const searchSeq = useRef(0)

  const loadStanding = useCallback(async (id: string, name: string, current = ++sequence.current) => {
    setLookup({ state: 'loading' })
    try {
      const standing = await violationsApi.standing(id, name, false)
      if (current === sequence.current) {
        setLookup({ state: 'ready', key: `${id}|${name}`, standing })
        setStudentName(prev => prev || standing.name)
      }
    } catch (cause) {
      if (current === sequence.current) {
        setLookup({
          state: 'error',
          message: cause instanceof Error ? cause.message : 'The standing could not be loaded.',
        })
      }
    }
  }, [])

  // Keep the chosen category valid if the list changes while the form is open.
  useEffect(() => {
    if (category && !categories.includes(category)) setCategory('')
  }, [categories, category])

  // Debounced people search when staff types into Student ID or Student name.
  useEffect(() => {
    if (!searchSource) {
      setMatches([])
      setSearchingPeople(false)
      return
    }
    const q = (searchSource === 'id' ? schoolId : studentName).trim()
    if (q.length < 2) {
      setMatches([])
      setSearchingPeople(false)
      return
    }
    const current = ++searchSeq.current
    setSearchingPeople(true)
    const timer = setTimeout(() => {
      void violationsApi
        .searchPeople(q)
        .then(list => {
          if (current === searchSeq.current) setMatches(Array.isArray(list) ? list : [])
        })
        .catch(() => {
          if (current === searchSeq.current) setMatches([])
        })
        .finally(() => {
          if (current === searchSeq.current) setSearchingPeople(false)
        })
    }, LOOKUP_DELAY_MS)
    return () => clearTimeout(timer)
  }, [schoolId, studentName, searchSource])

  // Debounced standing lookup once we have both a person ID and a chosen category.
  useEffect(() => {
    const current = ++sequence.current
    const id = schoolId.trim()
    if (id.length < 3 || !category) {
      setLookup({ state: 'idle' })
      return
    }
    setLookup({ state: 'loading' })
    const timer = setTimeout(() => void loadStanding(id, category, current), LOOKUP_DELAY_MS)
    return () => clearTimeout(timer)
  }, [schoolId, category, loadStanding])

  function choosePerson(person: ViolationPersonMatch) {
    setSelectedPerson(person)
    setSchoolId(person.schoolId)
    setStudentName(person.name)
    setSearchSource(null)
    setMatches([])
  }

  async function createInlineCategory() {
    const trimmed = newCategoryName.trim()
    if (trimmed.length < 2) {
      setCategoryMessage('Enter a category name (at least 2 characters).')
      return
    }
    const existing = categories.find(item => item.toLowerCase() === trimmed.toLowerCase())
    if (existing) {
      setCategoryMessage('This category already exists.')
      setCategory(existing)
      setAddingCategory(false)
      setNewCategoryName('')
      return
    }
    setCategoryBusy(true)
    setCategoryMessage('')
    try {
      const created = await violationCategoriesApi.create({
        name: trimmed,
        description: '',
        fineAmount: newCategoryFine.trim() || '0',
        allowedLevels: [...STUDENT_LEVELS],
      })
      onCategoryAdded?.(created)
      setCategory(created.name)
      setAddingCategory(false)
      setNewCategoryName('')
      setNewCategoryFine('100.00')
    } catch (cause) {
      if (cause instanceof Error && /already exists|duplicate/i.test(cause.message)) {
        setCategoryMessage('This category already exists.')
        const match = categories.find(item => item.toLowerCase() === trimmed.toLowerCase())
        if (match) setCategory(match)
      } else {
        setCategoryMessage(cause instanceof Error ? cause.message : 'The category could not be added.')
      }
    } finally {
      setCategoryBusy(false)
    }
  }

  const categoryError = !category ? 'Select a category.' : ''
  const detailsError = details.trim().length < 10 ? 'Enter at least 10 characters about what happened.' : ''
  const when = toInstant(incidentAt)
  const dateError =
    !incidentAt || Number.isNaN(when.getTime())
      ? 'Enter when it happened.'
      : when.getTime() > Date.now() + 60_000
        ? 'Choose a time no later than now.'
        : ''
  const idError = lookup.state === 'error' ? lookup.message : ''
  const currentKey = `${schoolId.trim()}|${category}`
  const standing = lookup.state === 'ready' && lookup.key === currentKey ? lookup.standing : null
  const levelBlocked = Boolean(standing && standing.levelAllowed === false)
  const canSave = Boolean(standing) && !categoryError && !levelBlocked && !detailsError && !dateError && !busy

  const activeRole = selectedPerson?.role ?? standing?.role ?? 'Student'
  const activeIdLabel = idLabel(activeRole)

  async function save(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (!standing || categoryError || detailsError || dateError || busy) return
    const body = {
      schoolId: schoolId.trim(),
      category,
      incidentAt: when.toISOString(),
      location: location.trim() || 'Library',
      details: details.trim(),
      fromPaperLog: false,
    }
    const payload = JSON.stringify(body)
    if (attempt.current.payload !== payload) attempt.current = { payload, key: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      await violationRequest(adminViolationsBase, {
        ...body,
        reviewToken: standing.reviewToken,
        requestKey: attempt.current.key,
      })
      onSaved('Violation saved. The person has been notified.')
    } catch (cause) {
      if (cause instanceof ViolationRequestError && cause.code === 'CONDUCT_STALE') {
        setError(`${cause.message} The steps below are up to date.`)
        void loadStanding(body.schoolId, body.category)
      } else {
        setError(cause instanceof Error ? cause.message : 'The violation could not be saved.')
      }
    } finally {
      setBusy(false)
    }
  }

  if (!categories.length && !canAddCategory) {
    return (
      <NoticeBanner
        tone="warning"
        action={
          <a className="text-xs font-semibold underline" href="/librarian/maintenance?tab=violation-rules">
            Open Library maintenance
          </a>
        }
      >
        No active violation category. Add one in Library maintenance → Violation rules.
      </NoticeBanner>
    )
  }

  return (
    <SectionCard className="my-4 p-5">
      <form onSubmit={save} noValidate aria-label="Record a violation" className="grid gap-4 sm:grid-cols-2">
        <h3 className="font-display text-base font-semibold text-[var(--sl-text-header)] sm:col-span-2">
          Record a violation
        </h3>
        {error ? (
          <div className="sm:col-span-2">
            <NoticeBanner tone="error">{error}</NoticeBanner>
          </div>
        ) : null}

        <FormField id="vr-school" label={activeIdLabel} required error={idError}>
          <input aria-required="true"
            id="vr-school"
            className="sl-input"
            value={schoolId}
            placeholder="Enter ID or search"
            onChange={event => {
              setSchoolId(event.target.value)
              setSelectedPerson(null)
              setSearchSource('id')
            }}
            autoComplete="off"
            aria-invalid={Boolean(idError)}
            aria-describedby={idError ? 'vr-school-error' : undefined}
          />
        </FormField>

        <FormField id="vr-name" label="Student name">
          <input
            id="vr-name"
            className="sl-input"
            value={studentName}
            placeholder="Search by name"
            onChange={event => {
              setStudentName(event.target.value)
              setSelectedPerson(null)
              setSearchSource('name')
            }}
            autoComplete="off"
          />
        </FormField>

        {searchSource && (searchingPeople || matches.length > 0) ? (
          <div
            role="listbox"
            aria-label="Matching people"
            className="rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-elevated)] p-2 sm:col-span-2"
          >
            {searchingPeople && matches.length === 0 ? (
              <p className="px-2 py-1 text-xs text-[var(--sl-text-secondary)]">Searching people…</p>
            ) : (
              <ul className="divide-y divide-[var(--sl-border)]">
                {matches.map(person => (
                  <li key={person.schoolId}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedPerson?.schoolId === person.schoolId}
                      onClick={() => choosePerson(person)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-sm hover:bg-[var(--sl-bg-subtle)]"
                    >
                      <span className="font-semibold text-[var(--sl-text-header)]">{person.name}</span>
                      <span className="text-xs text-[var(--sl-text-secondary)]">
                        {person.schoolId} · {[person.role, person.program, person.yearLevel].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {selectedPerson ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--sl-text-secondary)] sm:col-span-2">
            <span className="font-semibold text-[var(--sl-text-header)]">{selectedPerson.name}</span>
            <span>{idLabel(selectedPerson.role)}: {selectedPerson.schoolId}</span>
            <span>Role: {selectedPerson.role}</span>
            {selectedPerson.program ? <span>Program: {selectedPerson.program}</span> : null}
            {selectedPerson.yearLevel ? <span>Level: {selectedPerson.yearLevel}</span> : null}
          </div>
        ) : null}

        <FormField
          id="vr-category"
          label="Category"
          required
          className="sm:col-span-2"
          error={touched ? categoryError : ''}
        >
          <select aria-required="true"
            id="vr-category"
            className="sl-input"
            value={addingCategory ? ADD_CATEGORY_OPTION : category}
            onChange={event => {
              const next = event.target.value
              if (next === ADD_CATEGORY_OPTION) {
                setAddingCategory(true)
                setCategoryMessage('')
              } else {
                setAddingCategory(false)
                setCategoryMessage('')
                setCategory(next)
              }
            }}
          >
            <option value="" disabled>
              Select a category
            </option>
            {categories.map(name => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            {canAddCategory ? (
              <option value={ADD_CATEGORY_OPTION}>+ Add a new category…</option>
            ) : null}
          </select>
        </FormField>

        {categoryMessage && !addingCategory ? (
          <p role="status" className="text-xs font-medium text-amber-800 dark:text-amber-300 sm:col-span-2">
            {categoryMessage}
          </p>
        ) : null}

        {addingCategory ? (
          <div className="grid gap-3 rounded-[8px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-subtle)] p-4 sm:col-span-2 sm:grid-cols-2">
            <p className="text-xs font-semibold text-[var(--sl-text-header)] sm:col-span-2">
              Add a new violation category (saved to Library maintenance → Violation rules)
            </p>
            {categoryMessage ? (
              <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300 sm:col-span-2">
                {categoryMessage}
              </p>
            ) : null}
            <FormField id="vr-new-category" label="New category name" required>
              <input aria-required="true"
                id="vr-new-category"
                className="sl-input"
                maxLength={80}
                value={newCategoryName}
                onChange={event => setNewCategoryName(event.target.value)}
                placeholder="e.g., Food or drinks inside"
              />
            </FormField>
            <FormField id="vr-new-fine" label="Fine amount (PHP)" required>
              <input aria-required="true"
                id="vr-new-fine"
                className="sl-input"
                inputMode="decimal"
                value={newCategoryFine}
                onChange={event => setNewCategoryFine(event.target.value)}
              />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <Button
                type="button"
                variant="secondary"
                disabled={categoryBusy}
                onClick={() => {
                  setAddingCategory(false)
                  setCategoryMessage('')
                }}
              >
                Cancel
              </Button>
              <Button type="button" disabled={categoryBusy} onClick={() => void createInlineCategory()}>
                {categoryBusy ? 'Adding…' : 'Add category'}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-3 sm:col-span-2" aria-live="polite">
          {lookup.state === 'loading' ? (
            <p role="status" className="text-sm text-[var(--sl-text-secondary)]">
              Checking this person’s record…
            </p>
          ) : null}
          {standing ? (
            <div className="space-y-3 rounded-[8px] border border-[var(--sl-border)] bg-[var(--sl-bg-subtle)] p-4">
              <p className="font-semibold text-[var(--sl-text-header)]">
                {standing.name} · {standing.role}
                {standing.studentLevel ? ` · ${standing.studentLevel}` : ''}
              </p>
              {standing.levelAllowed === false ? (
                <NoticeBanner tone="warning">
                  {standing.levelReason ??
                    'This violation category does not apply to this student’s year or grade level.'}
                </NoticeBanner>
              ) : (
                <>
                  <ViolationProgress standing={standing} />
                  {standing.nextStep === 'Fine' && standing.amount ? (
                    <div
                      role="group"
                      aria-label="Amount to pay"
                      className="rounded-[8px] border border-[var(--sl-border-strong)] bg-[var(--sl-bg-elevated)] p-3"
                    >
                      <p className="text-xs font-semibold text-[var(--sl-text-secondary)]">Amount to pay</p>
                      <p className="text-xl font-bold tabular-nums text-[var(--sl-text-header)]">
                        {peso(standing.amount)}
                      </p>
                      <p className="text-xs text-[var(--sl-text-muted)]">
                        Set in Library maintenance → Violation rules. To change one fine, use Adjust on Fines &amp; charges.
                      </p>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>

        <FormField id="vr-when" label="When (Philippines)" required error={touched || dateError ? dateError : ''}>
          <input aria-required="true"
            id="vr-when"
            type="datetime-local"
            className="sl-input"
            value={incidentAt}
            max={manilaNow()}
            onChange={event => setIncidentAt(event.target.value)}
          />
        </FormField>
        <FormField id="vr-where" label="Where">
          <input
            id="vr-where"
            className="sl-input"
            value={location}
            maxLength={150}
            onChange={event => setLocation(event.target.value)}
          />
        </FormField>
        <FormField
          id="vr-details"
          label="What happened?"
          required
          className="sm:col-span-2"
          error={touched ? detailsError : ''}
        >
          <textarea aria-required="true"
            id="vr-details"
            className="sl-input h-24 py-2.5"
            value={details}
            maxLength={1000}
            onBlur={() => setTouched(true)}
            onChange={event => setDetails(event.target.value)}
          />
        </FormField>

        <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSave}>
            {busy ? 'Saving…' : standing ? recordButtonLabel(standing) : 'Record violation'}
          </Button>
        </div>
      </form>
    </SectionCard>
  )
}
