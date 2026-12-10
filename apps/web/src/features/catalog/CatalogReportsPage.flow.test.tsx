import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { CatalogReportsPage } from './CatalogReportsPage'
import { dashboardApi } from '../dashboard/dashboard-api'

vi.mock('./OperationalReports', () => ({ OperationalReports: () => <h3>Operational report content</h3> }))
vi.mock('../dashboard/dashboard-api', () => ({ dashboardApi: { downloadAdminSummary: vi.fn() } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('shows Dashboard summary and Operational reports together on one page without section switcher buttons or Collection review', () => {
  render(<MemoryRouter><CatalogReportsPage /></MemoryRouter>)

  expect(screen.queryByRole('navigation', { name: 'Report sections' })).toBeNull()
  expect(screen.queryByText(/Collection review/i)).toBeNull()
  expect(screen.queryByText(/Book collection review reports/i)).toBeNull()

  expect(screen.getByRole('heading', { name: 'Dashboard summary' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Operational reports' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Operational report content' })).toBeTruthy()
})

it('exports the dashboard summary PDF from the Dashboard summary section', async () => {
  render(<MemoryRouter><CatalogReportsPage /></MemoryRouter>)

  fireEvent.click(screen.getByText('Export dashboard summary'))
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard summary PDF' }))
  await waitFor(() => expect(dashboardApi.downloadAdminSummary).toHaveBeenCalledTimes(1))
})
