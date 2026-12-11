import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmBookActionDialog } from './ConfirmBookActionDialog'
import { BookCartDrawer } from './BookCartDrawer'
import { clearBookCartForTests } from './book-cart-store'

afterEach(() => {
  cleanup()
  clearBookCartForTests()
  vi.resetAllMocks()
})

describe('Borrower book-copy selection (Revision 11)', () => {
  it('shows copy conditions without accession numbers or barcodes, and excludes unavailable copies', () => {
    const onConfirm = vi.fn()
    render(
      <ConfirmBookActionDialog
        kind="borrow"
        title="Clean Code"
        availableCopies={[
          {
            copyId: 10,
            accessionNumber: 'STI-ACC-2026-000010',
            barcode: 'STIORMOC2026000010',
            condition: 'Damaged cover',
            shelf: 'Shelf A-1',
            availability: 'Borrowed',
          },
          {
            copyId: 11,
            accessionNumber: 'STI-ACC-2026-000011',
            barcode: 'STIORMOC2026000011',
            condition: 'New',
            shelf: 'Shelf A-1',
            deweyCode: '005.1',
            availability: 'Available',
          },
          {
            copyId: 12,
            accessionNumber: 'STI-ACC-2026-000012',
            barcode: 'STIORMOC2026000012',
            condition: 'Good',
            shelf: 'Shelf A-2',
            availability: 'Available',
          },
          {
            copyId: 13,
            accessionNumber: 'STI-ACC-2026-000013',
            barcode: 'STIORMOC2026000013',
            condition: 'Good',
            shelf: 'Shelf A-2',
            availability: 'Available',
          },
        ]}
        onCancel={() => {}}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByText(/Choose a copy to borrow \(3 available\)/i)).toBeTruthy()
    expect(screen.queryByText(/STI-ACC-2026-/)).toBeNull()
    expect(screen.queryByText(/STIORMOC2026/)).toBeNull()
    expect(screen.queryByText('Damaged cover')).toBeNull()

    expect(screen.getByText('New')).toBeTruthy()
    expect(screen.getByText('Good (Copy 1 of 2)')).toBeTruthy()
    expect(screen.getByText('Good (Copy 2 of 2)')).toBeTruthy()

    fireEvent.click(screen.getByLabelText(/Good \(Copy 2 of 2\)/i))
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }))

    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ copyId: 13, condition: 'Good' }))
  })

  it('updates selected copy accurately when the previously selected copy becomes unavailable', () => {
    const onConfirm = vi.fn()
    const { rerender } = render(
      <ConfirmBookActionDialog
        kind="borrow"
        title="Clean Code"
        initialCopyId={11}
        availableCopies={[
          {
            copyId: 11,
            accessionNumber: 'STI-ACC-2026-000011',
            barcode: 'STIORMOC2026000011',
            condition: 'New',
            shelf: 'Shelf A-1',
            availability: 'Available',
          },
          {
            copyId: 12,
            accessionNumber: 'STI-ACC-2026-000012',
            barcode: 'STIORMOC2026000012',
            condition: 'Good',
            shelf: 'Shelf A-2',
            availability: 'Available',
          },
        ]}
        onCancel={() => {}}
        onConfirm={onConfirm}
      />,
    )

    rerender(
      <ConfirmBookActionDialog
        kind="borrow"
        title="Clean Code"
        initialCopyId={11}
        availableCopies={[
          {
            copyId: 11,
            accessionNumber: 'STI-ACC-2026-000011',
            barcode: 'STIORMOC2026000011',
            condition: 'New',
            shelf: 'Shelf A-1',
            availability: 'Borrowed',
          },
          {
            copyId: 12,
            accessionNumber: 'STI-ACC-2026-000012',
            barcode: 'STIORMOC2026000012',
            condition: 'Good',
            shelf: 'Shelf A-2',
            availability: 'Available',
          },
        ]}
        onCancel={() => {}}
        onConfirm={onConfirm}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }))
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ copyId: 12 }))
  })

  it('shows condition badge in the borrow cart drawer without exposing accession numbers', () => {
    window.sessionStorage.setItem(
      'smartlib.book-cart.v1:anonymous',
      JSON.stringify([
        {
          titleId: 42,
          title: 'Clean Code',
          author: 'Robert Martin',
          isbn: '9780132350884',
          shelfLocation: 'Shelf A-1',
          callNumber: '005.1',
          previewBarcode: 'STIORMOC2026000011',
          coverImagePath: null,
          selectedCopyId: 11,
          selectedCondition: 'Good (Copy 1 of 2)',
          selectedAccessionNumber: 'STI-ACC-2026-000011',
        },
      ]),
    )

    render(
      <MemoryRouter>
        <BookCartDrawer
          open
          base="/student"
          libraryClosed={false}
          libraryClosedReason=""
          outstandingBalance={0}
          atBorrowLimit={false}
          bookLimit={3}
          onClose={() => {}}
          onSubmitted={() => {}}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('Condition: Good (Copy 1 of 2)')).toBeTruthy()
    expect(screen.queryByText(/STI-ACC-2026-000011/)).toBeNull()
  })
})
