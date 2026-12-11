import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './LoginPage'
import { RegistrationPage } from './RegistrationPage'
import { AdminLoginPage } from './AdminLoginPage'
import { ThemeProvider } from '../theme/ThemeProvider'

describe('authentication pages', () => {
  it('retains the borrowing selection when moving between login and registration', () => {
    const loginView=render(<MemoryRouter initialEntries={['/login?catalogTitleId=42']}><ThemeProvider><LoginPage /></ThemeProvider></MemoryRouter>)
    expect(screen.getByText(/Verify your school email and create a password to activate your account/)).toBeTruthy()
    expect(screen.getByRole('link',{name:'Activate your account'}).getAttribute('href')).toBe('/register?catalogTitleId=42')
    expect(screen.getByRole('link',{name:'Back to browsing'}).getAttribute('href')).toBe('/#catalog')
    loginView.unmount()
    render(<MemoryRouter initialEntries={['/register?catalogTitleId=42']}><RegistrationPage /></MemoryRouter>)
    expect(screen.getByRole('link',{name:'Sign In Here'}).getAttribute('href')).toBe('/login?catalogTitleId=42')
  })
  it('shows school-ID login without public personnel links with a registration link', () => {
    render(<MemoryRouter><ThemeProvider><LoginPage /></ThemeProvider></MemoryRouter>)
    expect(screen.queryByLabelText('Login as')).toBeNull()
    expect(screen.getByLabelText('User ID')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Activate your account' }).getAttribute('href')).toBe('/register')
    expect(screen.queryByRole('link', { name: 'System Administrator Login' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Forgot Password?' }).getAttribute('href')).toBe('/forgot-password')
  })

  it('pauses signup before the first semester starts and directs existing users to sign in', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { enabled: true, open: false } }) }))
    render(<MemoryRouter><RegistrationPage /></MemoryRouter>)
    expect(await screen.findByText(/Account activation opens when the library starts the semester/)).toBeTruthy()
    expect(screen.queryByLabelText('Account type')).toBeNull()
    expect(screen.queryByLabelText('Register as')).toBeNull()
    expect(screen.queryByLabelText('User ID')).toBeNull()
    expect(screen.getByRole('link', { name: 'Sign In Here' })).toBeTruthy()
  })

  it('auto-detects Student or Faculty by User ID without a role dropdown and continues to sign-in', async () => {
    const request = vi.fn(async (path: string, _options?: RequestInit) => ({
      ok: true,
      json: async () => ({ data: path.endsWith('/begin') ? { challengeId: 'test-challenge' }
        : path.endsWith('/verify') ? { grant: 'test-grant' }
        : path.endsWith('/complete') ? { schoolId: '0001234', role: 'Student' } : { enabled: true, open: true } }),
    }))
    vi.stubGlobal('fetch', request)
    function SignInDestination() {
      const location = useLocation()
      return <p>Sign in {location.state.registrationSchoolId} {location.search}</p>
    }
    render(<MemoryRouter initialEntries={['/register?catalogTitleId=42']}><Routes>
      <Route path="/register" element={<RegistrationPage popup />} />
      <Route path="/login" element={<SignInDestination />} />
    </Routes></MemoryRouter>)
    expect(screen.queryByLabelText('Account type')).toBeNull()
    fireEvent.change(await screen.findByLabelText('User ID'), { target: { value: '0001234' } })
    expect(screen.queryByLabelText('School Email')).toBeNull()
    expect(screen.queryByLabelText('Password')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send email code' }))
    fireEvent.change(await screen.findByLabelText('Email verification code'), { target: { value: '123456' } })
    const begin = request.mock.calls.find(call => call[0].endsWith('/begin'))
    expect(begin?.[1]?.body).toBe(JSON.stringify({ school_id: '0001234' }))
    expect(begin?.[0]).toBe('/api/v1/auth/account-activation/begin')
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'ExamplePass123' } })
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'ExamplePass123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText(/Account activated for 0001234/)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /I have read and acknowledge/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge and continue to sign in' }))
    expect(await screen.findByText('Sign in 0001234 ?catalogTitleId=42')).toBeTruthy()
  })

  it('provides a shared personnel login without a selectable role', () => {
    render(<MemoryRouter><ThemeProvider><AdminLoginPage /></ThemeProvider></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Library Personnel Login' })).toBeTruthy()
    expect(screen.getByLabelText('Personnel ID')).toBeTruthy()
    expect(screen.queryByLabelText('Login as')).toBeNull()
    expect(screen.getByRole('button', { name: 'Log In' })).toBeTruthy()
  })

  it('validates Personnel ID format and displays the personnel invalid credentials message', async () => {
    const request = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ code: 'INVALID_CREDENTIALS', message: 'Invalid personnel ID or password.' }),
    })
    vi.stubGlobal('fetch', request)
    render(<MemoryRouter><ThemeProvider><AdminLoginPage /></ThemeProvider></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))
    expect(screen.getByText('Personnel ID is required.')).toBeTruthy()
    const personnelInput = screen.getByPlaceholderText('Enter your Personnel ID')
    const passwordInput = screen.getByPlaceholderText('Enter your password')
    fireEvent.change(personnelInput, { target: { value: 'staff@ormoc.sti.edu.ph' } })
    fireEvent.change(passwordInput, { target: { value: 'wrong-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))
    expect(screen.getByText('Enter a valid Personnel ID.')).toBeTruthy()
    fireEvent.change(personnelInput, { target: { value: 'ADMIN-PORTAL-001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))
    expect(await screen.findByText('Invalid personnel ID or password.')).toBeTruthy()
  })

  it('uses one keyboard-operable password visibility control for personnel', () => {
    render(<MemoryRouter><ThemeProvider><AdminLoginPage /></ThemeProvider></MemoryRouter>)
    expect(screen.queryByRole('checkbox', { name: 'Show password' })).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Show password' })
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true')
    expect((document.querySelector('input[autocomplete="current-password"]') as HTMLInputElement).type).toBe('text')
  })

  it('asks before switching after email verification and cancel makes no switch request', async () => {
    const request = vi.fn(async (path: string, _options?: RequestInit) => ({
      ok: true,
      json: async () => ({ data: path.endsWith('/device') ? { enabled: true }
        : path.endsWith('/login') ? { otpRequired: true, challengeId: 'test-challenge', emailHint: 'te***@ormoc.sti.edu.ph' }
        : { deviceSwitchRequired: true, switchToken: 'test-switch' } }),
    }))
    vi.stubGlobal('fetch', request)
    render(<MemoryRouter><ThemeProvider><LoginPage popup /></ThemeProvider></MemoryRouter>)
    const remember = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Remember this device/ })
    expect(remember.checked).toBe(false)
    fireEvent.click(remember)
    fireEvent.change(screen.getByLabelText('User ID'), { target: { value: 'TEST-001' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-only' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))
    fireEvent.change(await screen.findByLabelText('Login code'), { target: { value: '123456' } })
    const passwordRequest = request.mock.calls.find(([path]) => path.endsWith('/auth/login'))
    expect(JSON.parse(String(passwordRequest?.[1]?.body)).remember_device).toBe(true)
    expect(await screen.findByRole('heading', { name: 'This account is signed in on another device.' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Log In' })).toBeTruthy()
    expect(request.mock.calls.some(([path]) => path.endsWith('/device/switch'))).toBe(false)
  })

  it('redirects personnel directly to their dashboard after login even with a prior deniedPath', async () => {
    const request = vi.fn(async (path: string) => ({
      ok: true,
      json: async () => ({
        data: path.endsWith('/login')
          ? {
              session: { userId: 1, schoolId: 'ADMIN-PORTAL-001', role: 'Librarian', exp: Math.floor(Date.now() / 1000) + 3600 },
              csrfToken: 'a'.repeat(64),
              user: { id: 1, schoolId: 'ADMIN-PORTAL-001', role: 'Librarian' },
            }
          : null,
      }),
    }))
    vi.stubGlobal('fetch', request)
    render(
      <MemoryRouter initialEntries={[{ pathname: '/admin/login', state: { deniedPath: '/librarian/payments' } }]}>
        <ThemeProvider>
          <Routes>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path="/librarian/dashboard" element={<p>Librarian dashboard landed</p>} />
            <Route path="/librarian/payments" element={<p>Payments page</p>} />
          </Routes>
        </ThemeProvider>
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByPlaceholderText('Enter your Personnel ID'), { target: { value: 'ADMIN-PORTAL-001' } })
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))
    expect(await screen.findByText('Librarian dashboard landed')).toBeTruthy()
    sessionStorage.clear()
  })
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
