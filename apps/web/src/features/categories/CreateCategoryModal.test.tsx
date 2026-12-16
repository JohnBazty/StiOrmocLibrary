import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addShelfFromCategoryPath, CreateCategoryModal } from './CreateCategoryModal'

function renderModal(ui: Parameters<typeof render>[0]) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('CreateCategoryModal', () => {
  const category = {
    categoryId: 7,
    categoryName: 'Programming',
    description: 'Software development books',
    shelfLocation: 'Shelf A',
    shelfColumn: 3,
    shelfRow: 5,
    shelfCompartments: [{ column: 3, row: 5 }],
    totalBooksCount: 3,
    totalThesisCount: 1,
    createdAt: '2026-09-25T00:00:00Z',
    updatedAt: null,
  }

  it('resets selected compartments to valid defaults when choosing a smaller shelf', () => {
    renderModal(
      <CreateCategoryModal
        category={category}
        shelves={[
          { id: 1, label: 'Shelf A', columnCount: 3, rowCount: 5 },
          { id: 2, label: 'Shelf B', columnCount: 1, rowCount: 2 },
        ]}
        saving={false}
        errors={{ shelfRow: 'Choose a valid row.' }}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /Column 3, Row 5, selected/i }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Choose a valid row.')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: /Shelf location/i }), { target: { value: 'Shelf B' } })
    expect(screen.getByRole('button', { name: /Column 1, Row 1, selected/i }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Column 1, Row 2$/i }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('button', { name: /Column 3, Row 5/i })).toBeNull()
  })

  it('requires a managed shelf when the current location is unavailable', () => {
    renderModal(<CreateCategoryModal category={category} shelves={[]} saving={false} errors={{}} onSubmit={vi.fn()} onClose={vi.fn()} />)
    expect((screen.getByRole('button', { name: 'Save category' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('link', { name: 'Add a new shelf' }).getAttribute('href')).toBe(addShelfFromCategoryPath)
    expect((screen.getByRole('combobox', { name: /Shelf location/i }) as HTMLSelectElement).value).toBe('')
  })

  it('links to Locations so staff can add a shelf from create category', () => {
    const onClose = vi.fn()
    renderModal(<CreateCategoryModal category={null} shelves={[{ id: 1, label: 'Shelf A', columnCount: 1, rowCount: 1 }]} saving={false} errors={{}} onSubmit={vi.fn()} onClose={onClose} />)
    const link = screen.getByRole('link', { name: 'Add a new shelf' })
    expect(link.getAttribute('href')).toBe(addShelfFromCategoryPath)
    fireEvent.click(link)
    expect(onClose).toHaveBeenCalled()
  })

  it('allows selecting multiple compartments for one category and submits them', async () => {
    const submit = vi.fn().mockResolvedValue(undefined)
    renderModal(
      <CreateCategoryModal
        category={null}
        shelves={[{ id: 4, label: 'Cabinet 4-B / West Wing', columnCount: 3, rowCount: 2 }]}
        saving={false}
        errors={{}}
        onSubmit={submit}
        onClose={() => undefined}
      />,
    )
    fireEvent.change(screen.getByLabelText(/Category name/i), { target: { value: 'Programming' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Computer programming books' } })
    fireEvent.change(screen.getByRole('combobox', { name: /Shelf location/i }), { target: { value: 'Cabinet 4-B / West Wing' } })

    // Default C1·R1 is selected; also select C1·R2 and C2·R1
    fireEvent.click(screen.getByRole('button', { name: /Column 1, Row 2$/i }))
    fireEvent.click(screen.getByRole('button', { name: /Column 2, Row 1$/i }))
    expect(screen.getByText(/3 compartments selected:/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save category' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({
        categoryName: 'Programming',
        description: 'Computer programming books',
        shelfLocation: 'Cabinet 4-B / West Wing',
        shelfColumn: 1,
        shelfRow: 1,
        shelfCompartments: [
          { column: 1, row: 1 },
          { column: 1, row: 2 },
          { column: 2, row: 1 },
        ],
      }),
    )
  })
})

afterEach(cleanup)
