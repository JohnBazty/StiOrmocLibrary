import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { ShelfManagement } from './ShelfManagement'
import type { ManagedShelf } from './types'

afterEach(cleanup)

function makeShelves(count: number): ManagedShelf[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    label: `Shelf ${String(idx + 1).padStart(2, '0')}`,
    columnCount: 3,
    rowCount: 5,
    defaultCapacity: 5000,
    capacityConfigured: true,
    status: 'Active',
    version: 1,
    used: 0,
    capacity: 75000,
    remaining: 75000,
    compartments: [],
  }))
}

it('hides pagination controls when shelves fit on one page', () => {
  render(
    <MemoryRouter>
      <ShelfManagement shelves={makeShelves(5)} onRefresh={async () => {}} />
    </MemoryRouter>,
  )

  expect(screen.getByText('Shelf 01')).toBeTruthy()
  expect(screen.getByText('Shelf 05')).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'Managed shelves pagination' })).toBeNull()
})

it('paginates managed shelves 5 per page and navigates between pages', () => {
  render(
    <MemoryRouter>
      <ShelfManagement shelves={makeShelves(13)} onRefresh={async () => {}} />
    </MemoryRouter>,
  )

  expect(screen.getByText('Shelf 01')).toBeTruthy()
  expect(screen.getByText('Shelf 05')).toBeTruthy()
  expect(screen.queryByText('Shelf 06')).toBeNull()
  expect(screen.getByText('1–5')).toBeTruthy()
  expect(screen.getAllByText('13').length).toBeGreaterThanOrEqual(1)

  const nav = screen.getByRole('navigation', { name: 'Managed shelves pagination' })
  expect(nav).toBeTruthy()

  const prev = screen.getByRole('button', { name: 'Previous' })
  const next = screen.getByRole('button', { name: 'Next' })
  expect((prev as HTMLButtonElement).disabled).toBe(true)
  expect((next as HTMLButtonElement).disabled).toBe(false)

  fireEvent.click(next)

  expect(screen.queryByText('Shelf 05')).toBeNull()
  expect(screen.getByText('Shelf 06')).toBeTruthy()
  expect(screen.getByText('Shelf 10')).toBeTruthy()
  expect(screen.getByText('6–10')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: '3' }))

  expect(screen.queryByText('Shelf 10')).toBeNull()
  expect(screen.getByText('Shelf 11')).toBeTruthy()
  expect(screen.getByText('Shelf 13')).toBeTruthy()
  expect(screen.getByText('11–13')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: '1' }))
  expect(screen.getByText('Shelf 01')).toBeTruthy()
  expect(screen.queryByText('Shelf 06')).toBeNull()
})

it('clamps back to page 1 when the shelf list shrinks', () => {
  const { rerender } = render(
    <MemoryRouter>
      <ShelfManagement shelves={makeShelves(13)} onRefresh={async () => {}} />
    </MemoryRouter>,
  )

  fireEvent.click(screen.getByRole('button', { name: '3' }))
  expect(screen.getByText('Shelf 11')).toBeTruthy()

  rerender(
    <MemoryRouter>
      <ShelfManagement shelves={makeShelves(4)} onRefresh={async () => {}} />
    </MemoryRouter>,
  )

  expect(screen.getByText('Shelf 01')).toBeTruthy()
  expect(screen.getByText('Shelf 04')).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'Managed shelves pagination' })).toBeNull()
})

it('filters shelves by name and resets pagination', () => {
  render(
    <MemoryRouter>
      <ShelfManagement shelves={makeShelves(13)} onRefresh={async () => {}} />
    </MemoryRouter>,
  )

  fireEvent.click(screen.getByRole('button', { name: '3' }))
  expect(screen.getByText('Shelf 11')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Search shelves'), { target: { value: 'Shelf 02' } })
  expect(screen.getByText('Shelf 02')).toBeTruthy()
  expect(screen.queryByText('Shelf 11')).toBeNull()
  expect(screen.queryByRole('navigation', { name: 'Managed shelves pagination' })).toBeNull()
})
