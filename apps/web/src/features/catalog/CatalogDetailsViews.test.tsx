import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CatalogDetailsPanel } from './CatalogDetailsPanel'
import { confirmLeave } from '../../components/UnsavedChanges'

const api = vi.hoisted(() => ({ detail: vi.fn(), options: vi.fn(), saveDetails: vi.fn(), digital: vi.fn() }))
vi.mock('./enhanced-catalog-api', () => ({ enhancedCatalog: api }))
vi.mock('../../components/SelectedFilePreview', () => ({ SelectedFilePreview: () => null }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('protects a selected digital file in files view during navigation without saving unrelated metadata', async () => {
  api.detail.mockResolvedValue({ id: 1, title: 'Example', version: 1, programs: [], courses: [], files: [], copies: [], kind: 'Book' })
  api.options.mockResolvedValue({ programs: [], courses: [], types: [] })
  const leave = vi.fn()
  render(<><button onClick={() => confirmLeave(leave)}>Another title tab</button><CatalogDetailsPanel titleId={1} editable view="files" /></>)
  const picker = await screen.findByLabelText('Digital book PDF')
  fireEvent.change(picker, { target: { files: [new File(['example'], 'example.pdf', { type: 'application/pdf' })] } })
  fireEvent.click(screen.getByRole('button', { name: 'Another title tab' }))
  expect(screen.getByRole('alertdialog')).toBeTruthy()
  expect(leave).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect((await screen.findByRole('alert')).textContent).toContain('permission')
  expect(api.saveDetails).not.toHaveBeenCalled()
  expect(api.digital).not.toHaveBeenCalled()
})

it('omits Digital Copy in all view and condenses physical copies with an expandable paginated list', async () => {
  const copies = Array.from({ length: 7 }, (_, i) => ({
    id: i + 1,
    accession: `STI-ACC-2026-00000${i + 1}`,
    shelf: 'Shelf A-1',
    shelfColumn: 1,
    shelfRow: 1,
    availability: i < 5 ? 'Available' : 'Borrowed',
    deweyCode: '005.1',
    deweyDescription: 'Programming',
  }))
  api.detail.mockResolvedValue({ id: 1, title: 'Example', version: 1, programs: [], courses: [], files: [], copies, kind: 'Book' })
  render(<CatalogDetailsPanel titleId={1} view="all" />)
  expect(await screen.findByText('Physical copies (7)')).toBeTruthy()
  expect(screen.queryByText(/Digital files/i)).toBeNull()
  expect(screen.queryByText('STI-ACC-2026-000001')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /View copies \(7\)/i }))
  expect(screen.getByText('STI-ACC-2026-000001')).toBeTruthy()
  expect(screen.queryByText('STI-ACC-2026-000006')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('STI-ACC-2026-000006')).toBeTruthy()
})
