import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminUsersPage } from './AdminUsersPage'
import { usersApi } from './users-api'

const currentRole = vi.hoisted(() => ({ value: 'Librarian' as 'Librarian' | 'Admin' | 'Staff' }))
vi.mock('../auth/auth-storage', () => ({
  getCurrentIdentity: () => ({ role: currentRole.value }),
  getCsrfToken: () => 'fixture-token',
}))
vi.mock('./users-api', () => ({
  usersApi: { directory: vi.fn(), programs: vi.fn(), summary: vi.fn(), detail: vi.fn(), createStaff: vi.fn() },
}))
beforeEach(()=>{currentRole.value='Librarian';vi.stubGlobal('fetch',vi.fn(async()=>Response.json({data:{activeUsers:1,cleared:1,notCleared:0,unknown:0,generatedAt:'2026-11-15T00:00:00Z'}})))})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})

it('shows roster-only students without account actions when Not registered is selected', async () => {
  vi.mocked(usersApi.summary).mockResolvedValue({
    active_accounts: 1, deactivated_accounts: 0, archived_accounts: 0,
    student_accounts: 1, faculty_accounts: 0, staff_accounts: 0,
  })
  vi.mocked(usersApi.programs).mockResolvedValue(['BSIT'])
  vi.mocked(usersApi.directory).mockImplementation(async filters => ({
    rows: filters.status === 'Not registered' ? [{
      id: null, school_id: '00000123', role: 'Student', account_status: 'Not registered',
      full_name: 'Roster Student', email: '—', program: 'BSIT', year_or_unit: '1st Year', clearance_status: '—',
    }] : [],
    pagination: { page: 1, limit: 25, total: 1, total_pages: 1 },
  }))
  render(<AdminUsersPage />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Account status' }), { target: { value: 'Not registered' } })
  expect(await screen.findByText('Roster Student')).toBeTruthy()
  expect(screen.getByText('Account not created')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'View record' })).toBeNull()
  expect(usersApi.directory).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'Not registered', page: 1 }), expect.any(AbortSignal))
})

it('creates Staff accounts from official school details without asking Admin to set a password', async () => {
  vi.mocked(usersApi.createStaff).mockResolvedValue({ accountId: 42, schoolId: 'STAFF-QA' })
  render(<AdminUsersPage />)
  fireEvent.click(screen.getByRole('button', { name: 'Set up Staff account' }))
  for (const [label, value] of [
    ['First name', 'Test'], ['Last name', 'Staff'], ['Employee ID', 'STAFF-QA'], ['Ormoc school email', 'staff-qa@ormoc.sti.edu.ph'],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
  expect(screen.queryByLabelText('Password')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create Staff account' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
  expect(await screen.findByText(/Staff account STAFF-QA created/)).toBeTruthy()
  expect(usersApi.createStaff).toHaveBeenCalledWith({
    first_name: 'Test', last_name: 'Staff', school_id: 'STAFF-QA', school_email: 'staff-qa@ormoc.sti.edu.ph',
  })
})

it('shows the unregistered-student alert for canonical Librarian and Admin roles and hides it from Staff', async () => {
  vi.mocked(usersApi.summary).mockResolvedValue({
    active_accounts: 10, deactivated_accounts: 0, archived_accounts: 0,
    student_accounts: 8, faculty_accounts: 2, staff_accounts: 0,
    unregistered_students: 5, registered_not_activated_students: 2, registration_semester_id: 7,
  })
  vi.mocked(usersApi.programs).mockResolvedValue(['BSIT'])
  vi.mocked(usersApi.directory).mockResolvedValue({ rows: [], pagination: { page: 1, limit: 25, total: 0, total_pages: 0 } })

  currentRole.value = 'Librarian'
  const view = render(<AdminUsersPage />)
  expect(await screen.findByText(/5 imported students have not registered an account/i)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open roster' }).getAttribute('href')).toBe('/librarian/users/enrollment?registration_status=not_registered')
  view.unmount()

  currentRole.value = 'Admin'
  const adminView = render(<AdminUsersPage />)
  expect(await screen.findByText(/5 imported students have not registered an account/i)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open roster' }).getAttribute('href')).toBe('/admin/users/enrollment?registration_status=not_registered')
  adminView.unmount()

  currentRole.value = 'Staff'
  render(<AdminUsersPage />)
  await screen.findByRole('heading', { name: 'Library Users' })
  expect(screen.queryByText(/imported students have not registered an account/i)).toBeNull()
})
