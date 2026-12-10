import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AdminNotificationsPage } from './AdminNotificationsPage'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('shows Admin account activity and profile changes with links to the permitted pages', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: {
    activity: [{ id: 'event-2', kind: 'profile', title: 'User updated their profile', body: 'Other User (ST-2) changed first name.', createdAt: '2026-09-28T09:00:00Z', actionPath: '/admin/users' }],
  } }) })))
  render(<MemoryRouter><AdminNotificationsPage /></MemoryRouter>)
  expect(await screen.findByText('User updated their profile')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'View users' }).getAttribute('href')).toBe('/admin/users')
})

it('shows an access error without falsely reporting an empty inbox', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ message: 'Your role cannot access this resource.' }) })))
  render(<MemoryRouter><AdminNotificationsPage /></MemoryRouter>)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Your role cannot access this resource.')
  expect(screen.queryByText('No recent account changes.')).toBeNull()
})

it('opens a lost report for clearance review', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { activity: [{ id: 'lost-2', kind: 'lost', title: 'Lost book reported', body: '1984 was reported lost.', createdAt: '2026-11-17T01:00:00Z', actionPath: '/librarian/clearance' }] } }) })))
  render(<MemoryRouter><AdminNotificationsPage /></MemoryRouter>)
  expect((await screen.findByRole('link', { name: 'Review lost report' })).getAttribute('href')).toBe('/librarian/clearance')
})

it('paginates admin account activity when more than 10 items exist', async () => {
  const activity = Array.from({ length: 12 }, (_, index) => ({
    id: `event-${index + 1}`,
    kind: 'profile' as const,
    title: `Account update ${index + 1}`,
    body: `Details for item ${index + 1}`,
    createdAt: '2026-09-28T09:00:00Z',
    actionPath: '/admin/users',
  }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { activity } }) })))
  render(<MemoryRouter><AdminNotificationsPage /></MemoryRouter>)
  expect(await screen.findByText('Account update 1')).toBeTruthy()
  expect(screen.queryByText('Account update 11')).toBeNull()
  expect(screen.getByText('Page 1 of 2')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText('Account update 11')).toBeTruthy()
  expect(screen.queryByText('Account update 1')).toBeNull()
  expect(screen.getByText('Page 2 of 2')).toBeTruthy()
})
