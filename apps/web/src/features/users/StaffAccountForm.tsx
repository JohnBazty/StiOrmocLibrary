import { useState, type FormEvent } from 'react'
import { RequiredMark, Button, SectionCard } from '../../components/ui'
import { usersApi } from './users-api'
import { confirmLeave, UnsavedGuard } from '../../components/UnsavedChanges'
import { useConfirmSave } from '../../components/ConfirmSaveDialog'

const initial = { first_name: '', last_name: '', school_id: '', school_email: '' }
const fields = [
  { key: 'first_name', label: 'First name', type: 'text', maxLength: 100 },
  { key: 'last_name', label: 'Last name', type: 'text', maxLength: 100 },
  { key: 'school_id', label: 'Employee ID', type: 'text', maxLength: 50 },
  { key: 'school_email', label: 'Ormoc school email', type: 'email', maxLength: 191 },
] as const

export function StaffAccountForm({ onClose, onCreated }: { onClose: () => void; onCreated: (schoolId: string) => void }) {
  const [form, setForm] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { ask, dialog: confirmSave } = useConfirmSave()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    ask(`Create a Staff account for ${form.first_name} ${form.last_name}.`, () => { void createAccount() })
  }
  async function createAccount() {
    setBusy(true)
    setError('')
    try {
      const created = await usersApi.createStaff(form)
      onCreated(created.schoolId)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the Staff account.')
    } finally { setBusy(false) }
  }

  return <SectionCard className="mb-5 p-5">
    <UnsavedGuard className="contents" cleanOnSubmit><form onSubmit={submit} className="space-y-4" aria-labelledby="staff-setup-heading">
      <h2 id="staff-setup-heading" className="text-lg font-bold">Set up Staff account</h2>
      <p className="text-sm">Use the staff member’s official Employee ID and Ormoc email. They’ll verify their email and choose their own password from the personnel login page.</p>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
        {fields.map(({ key, label, type, maxLength }) => <label key={key} className="text-sm font-semibold">
          {label}<RequiredMark />
          <input type={type} value={form[key]} maxLength={maxLength} required
            className="mt-1 block min-h-11 w-full rounded-xl border border-current/25 bg-transparent px-3"
            onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} />
        </label>)}
      </fieldset>
      {error && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create Staff account'}</Button>
        <Button variant="secondary" onClick={() => confirmLeave(onClose)} disabled={busy}>Cancel</Button>
      </div>
    </form></UnsavedGuard>
    {confirmSave}
  </SectionCard>
}
