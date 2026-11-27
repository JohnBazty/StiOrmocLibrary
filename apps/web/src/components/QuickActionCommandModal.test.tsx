import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuickActionCommandModal } from './QuickActionCommandModal'

afterEach(() => cleanup())

describe('QuickActionCommandModal', () => {
  it('opens on Ctrl+K and filters staff quick actions', () => {
    const onOpenChange = vi.fn()
    render(
      <MemoryRouter>
        <QuickActionCommandModal role="librarian" open={false} onOpenChange={onOpenChange} />
      </MemoryRouter>,
    )

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(onOpenChange).toHaveBeenCalledWith(true)
  })

  it('displays role-specific actions and filters by search query', () => {
    render(
      <MemoryRouter>
        <QuickActionCommandModal role="librarian" open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect(screen.getByText('Open Circulation Desk (Borrow & Return)')).toBeTruthy()
    expect(screen.getByText('Open Attendance Scanner')).toBeTruthy()

    const search = screen.getByLabelText('Search quick actions')
    fireEvent.change(search, { target: { value: 'Attendance' } })
    expect(screen.getByText('Open Attendance Scanner')).toBeTruthy()
    expect(screen.queryByText('Fines & Collections')).toBeNull()
  })
})
