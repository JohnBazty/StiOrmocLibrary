import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'
import { cleanup, fireEvent, render as baseRender, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProfileAvatarPage } from './ProfileAvatarPage'

const render = (ui: ReactElement) => baseRender(<MemoryRouter>{ui}</MemoryRouter>)
const api = vi.hoisted(() => ({ myProfile: vi.fn(), saveMyProfile: vi.fn() }))
vi.mock('./users-api', () => ({ usersApi: api }))
vi.mock('../auth/auth-storage', () => ({ getCsrfToken: () => 'test-token' }))

beforeEach(() => {
  api.myProfile.mockResolvedValue({ id: 9, role: 'Student', account_status: 'Active', school_id: 'STI-9', email: 'student@ormoc.sti.edu.ph', first_name: 'Test', last_name: 'Student', program_strand: 'BSIT', year_grade_level: '2nd Year' })
  api.saveMyProfile.mockResolvedValue({ changed_fields: ['year_grade_level'] })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { currentUrl: null, pending: null } }) })))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals() })

it('shows personal and academic details as read-only with no save action', async () => {
 render(<ProfileAvatarPage />)
 await screen.findByDisplayValue('STI-9')
 for(const label of ['First name','Last name','Program / strand','Year / grade level','Student ID','School email'])expect((screen.getByRole('textbox',{name:label}) as HTMLInputElement).readOnly).toBe(true)
 expect(screen.queryByRole('button',{name:'Save my profile'})).toBeNull()
 expect(screen.getByText('Profile details are view-only. Contact library staff for corrections.')).toBeTruthy()
 expect(api.saveMyProfile).not.toHaveBeenCalled()
})

it('opens school details independently with read-only identity fields', async () => {
  baseRender(<MemoryRouter initialEntries={['/student/profile?section=school']}><ProfileAvatarPage /></MemoryRouter>)
  expect((await screen.findByDisplayValue('STI-9') as HTMLInputElement).readOnly).toBe(true)
  expect((screen.getByDisplayValue('student@ormoc.sti.edu.ph') as HTMLInputElement).readOnly).toBe(true)
  expect(screen.getByRole('textbox',{name:'Year / grade level'})).toBeTruthy()
  expect(screen.queryByRole('textbox',{name:'First name'})).toBeNull()
  expect(screen.queryByLabelText('New picture')).toBeNull()
})
it('opens the photo section independently without personal or school forms', async () => {
  baseRender(<MemoryRouter initialEntries={['/student/profile?section=photo']}><ProfileAvatarPage /></MemoryRouter>)
  expect(await screen.findByLabelText('New picture')).toBeTruthy()
  expect(screen.queryByRole('textbox',{name:'First name'})).toBeNull()
  expect(screen.queryByRole('textbox',{name:'School email'})).toBeNull()
})

it('previews a selected picture without replacing the approved photo and clears it after removal', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:picture-preview') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { currentUrl: '/approved.jpg', pending: { id: 1, submittedAt: '2026-10-11' } } }) })))
  render(<ProfileAvatarPage />)
  expect((await screen.findByAltText('Your profile picture')).getAttribute('src')).toBe('/approved.jpg')
  fireEvent.change(screen.getByLabelText('New picture'), { target: { files: [new File(['image'], 'new-picture.png', { type: 'image/png' })] } })
  expect((await screen.findByAltText('New picture preview')).getAttribute('src')).toBe('blob:picture-preview')
  expect(screen.getByText(/select it again/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove selected picture' }))
  expect(screen.getByAltText('Your profile picture').getAttribute('src')).toBe('/approved.jpg')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picture-preview')
  expect((screen.getByRole('button', { name: 'Save picture' }) as HTMLButtonElement).disabled).toBe(true)
})

it('rejects an unsupported image before it can be submitted', async () => {
  render(<ProfileAvatarPage />)
  await screen.findByDisplayValue('STI-9')
  fireEvent.change(screen.getByLabelText('New picture'), { target: { files: [new File(['document'], 'file.pdf', { type: 'application/pdf' })] } })
  expect(screen.getByRole('alert').textContent).toContain('Choose a PNG, JPEG, or WebP image up to 2 MB.')
  expect((screen.getByRole('button', { name: 'Save picture' }) as HTMLButtonElement).disabled).toBe(true)
})

it('shows the new picture immediately after it is saved', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:picture-preview') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() })
  let uploaded = false
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { uploaded = true; return { ok: true, json: async () => ({ message: 'Submitted' }) } }
    return { ok: true, json: async () => ({ data: { currentUrl: uploaded ? '/new-picture.png' : '/approved.jpg', pending: null } }) }
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<ProfileAvatarPage />)
  await screen.findByAltText('Your profile picture')
  const image = new File(['image'], 'new-picture.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText('New picture'), { target: { files: [image] } })
  fireEvent.click(screen.getByRole('button', { name: 'Save picture' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm & save picture' }))
  const status = await screen.findByText('Your profile picture has been updated.')
  expect(status.getAttribute('data-tone')).toBe('success')
  const upload = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
  expect((upload?.[1]?.body as FormData).get('image')).toBe(image)
  expect(screen.getByAltText('Your profile picture').getAttribute('src')).toBe('/new-picture.png')
  expect(screen.queryByAltText('New picture preview')).toBeNull()
})

it('retries activation confirmation email using authenticated session without sending school IDs or email addresses', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/account-activation/resend-confirmation' && init?.method === 'POST') {
      return {
        ok: true,
        json: async () => ({
          data: {
            confirmationEmail: {
              status: 'accepted',
              message: 'Your account is active. The email provider accepted the confirmation message; inbox delivery is not confirmed.',
              retryable: false,
            },
          },
        }),
      }
    }
    return { ok: true, json: async () => ({ data: { currentUrl: null, pending: null } }) }
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<ProfileAvatarPage />)
  await screen.findByDisplayValue('STI-9')
  fireEvent.click(screen.getByRole('button', { name: 'Resend activation confirmation email' }))
  expect(await screen.findByText(/provider accepted the confirmation message; inbox delivery is not confirmed/i)).toBeTruthy()
  const retryCall = fetchMock.mock.calls.find(([url]) => url === '/api/v1/auth/account-activation/resend-confirmation')
  expect(retryCall?.[1]?.credentials).toBe('include')
  expect(retryCall?.[1]?.body).toBeUndefined()
  expect((retryCall?.[1]?.headers as Record<string, string>)?.['X-CSRF-Token']).toBe('test-token')
})
