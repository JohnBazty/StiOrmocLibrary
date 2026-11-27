import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookCartDrawer } from './BookCartDrawer'

const submitMock = vi.fn()
const removeItemMock = vi.fn()
const removeItemsMock = vi.fn()

vi.mock('./book-cart-api', () => ({
  BookCartApiError: class BookCartApiError extends Error {},
  submitBorrowRequest: (...args: unknown[]) => submitMock(...args),
}))

vi.mock('./book-cart-store', () => ({
  useBookCart: () => ({
    items: [
      {
        titleId: 42,
        title: 'Clean Code',
        author: 'Robert C. Martin',
        isbn: '9780132350884',
        coverImagePath: null,
        shelfLocation: null,
        callNumber: null,
        previewBarcode: null,
      },
    ],
    removeItem: removeItemMock,
    removeItems: removeItemsMock,
  }),
}))

beforeEach(() => {
  submitMock.mockReset()
  removeItemMock.mockReset()
  removeItemsMock.mockReset()
})

afterEach(() => cleanup())

describe('BookCartDrawer', () => {
  it('renders cart items and submits borrow request directly from the drawer', async () => {
    submitMock.mockResolvedValue({
      instructions: 'Present your ID at the desk.',
    })
    const onSubmitted = vi.fn()

    render(
      <MemoryRouter>
        <BookCartDrawer
          open={true}
          base="/student"
          libraryClosed={false}
          libraryClosedReason=""
          outstandingBalance={0}
          atBorrowLimit={false}
          bookLimit={2}
          onClose={vi.fn()}
          onSubmitted={onSubmitted}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('Book cart (1)')).toBeTruthy()
    expect(screen.getByText('Clean Code')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Send borrow request/i }))
    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1))
    expect(removeItemsMock).toHaveBeenCalledWith([42])
    expect(onSubmitted).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/Borrow request sent to desk/i)).toBeTruthy()
  })
})
