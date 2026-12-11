import { useEffect, useState } from 'react'
import { Button } from '../../components/ui'
import { AcademicSelect } from './AcademicSelect'
import { useAcademicOptions } from './academic-options'
import { usersApi } from './users-api'

export function FacultyDepartment({ accountId }: { accountId: number }) {
  const [current, setCurrent] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [review, setReview] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { departments } = useAcademicOptions('Faculty')

  useEffect(() => {
    let active = true
    setLoading(true)
    void usersApi
      .facultyDepartment(accountId)
      .then(r => {
        if (active) {
          setCurrent(r.department)
          setDraft(r.department ?? '')
        }
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load department.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [accountId])

  async function save() {
    setSaving(true)
    setError('')
    try {
      const r = await usersApi.saveFacultyDepartment(accountId, draft, current)
      setCurrent(r.department)
      setDraft(r.department ?? '')
      setReview(false)
      setNotice('Faculty department saved. Reports now use this assignment.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save department.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mt-4 space-y-3 rounded-xl border border-current/20 p-4" aria-label="Faculty department setup">
      <h3 className="font-bold">Faculty department</h3>
      <p className="text-sm">
        Use a maintained school department. This filters current reports; earlier records are not rewritten.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" data-tone="success">
          {notice}
        </p>
      )}
      {loading ? (
        <p role="status">Loading department…</p>
      ) : (
        <>
          <label className="block text-sm font-semibold">
            Department
            <AcademicSelect
              allowCustom
              ariaLabel="Department"
              value={draft}
              options={departments}
              placeholder="Not assigned"
              disabled={saving}
              className="mt-1 block min-h-11 w-full rounded-lg border border-current/30 bg-white px-3 text-slate-950 dark:bg-slate-900 dark:text-white"
              onChange={value => {
                setDraft(value)
                setReview(false)
                setNotice('')
              }}
            />
          </label>
          <p className="text-sm">Choose &ldquo;Not assigned&rdquo; to clear the department assignment.</p>
          {review ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-sm">
                Change from {current ?? 'Not assigned'} to {draft.trim() || 'Not assigned'}?
              </p>
              <Button disabled={saving} onClick={() => void save()}>
                Confirm department
              </Button>
              <Button variant="secondary" disabled={saving} onClick={() => setReview(false)}>
                Keep editing
              </Button>
            </div>
          ) : (
            <Button
              disabled={saving || draft.trim() === (current ?? '') || Boolean(error)}
              onClick={() => setReview(true)}
            >
              Review department
            </Button>
          )}
        </>
      )}
    </section>
  )
}
