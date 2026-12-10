import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RowActions } from './RowActions'

afterEach(cleanup)

describe('RowActions', () => {
  it('starts collapsed and closes after selecting the existing action', () => {
    const select = vi.fn()
    render(<RowActions label="Actions for Chemistry"><button onClick={select}>View details</button></RowActions>)
    const trigger = screen.getByText('Actions')
    const disclosure = trigger.closest('details')!
    expect(trigger.getAttribute('aria-label')).toBe('Actions for Chemistry')
    expect(disclosure.open).toBe(false)
    fireEvent.click(trigger)
    expect(disclosure.open).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'View details' }))
    expect(select).toHaveBeenCalledTimes(1)
    expect(disclosure.open).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('preserves disabled actions and dismisses on Escape and outside interaction', () => {
    const select = vi.fn()
    render(<><RowActions label="Actions for occupied category"><button disabled onClick={select}>Delete category</button></RowActions><button>Outside</button></>)
    const trigger = screen.getByText('Actions')
    const disclosure = trigger.closest('details')!
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Delete category' }))
    expect(select).not.toHaveBeenCalled()
    expect(disclosure.open).toBe(true)
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(disclosure.open).toBe(false)
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(trigger)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }))
    expect(disclosure.open).toBe(false)
  })

  it('renders the menu in a fixed portal outside the table row and closes other open menus', () => {
    render(
      <>
        <RowActions label="Actions for Botany">
          <button>Edit Botany</button>
        </RowActions>
        <RowActions label="Actions for Science">
          <button>Edit Science</button>
        </RowActions>
      </>,
    )

    const botanyTrigger = screen.getByLabelText('Actions for Botany')
    const scienceTrigger = screen.getByLabelText('Actions for Science')
    const botanyDisclosure = botanyTrigger.closest('details')!
    const scienceDisclosure = scienceTrigger.closest('details')!

    expect(screen.queryByRole('button', { name: 'Edit Botany' })).toBeNull()

    fireEvent.click(botanyTrigger)
    const editBotany = screen.getByRole('button', { name: 'Edit Botany' })
    const menu = editBotany.closest('[role="menu"]') as HTMLElement | null
    expect(menu).toBeTruthy()
    expect(botanyDisclosure.contains(menu)).toBe(false)
    expect(menu?.style.position).toBe('fixed')

    fireEvent.click(scienceTrigger)
    expect(botanyDisclosure.open).toBe(false)
    expect(scienceDisclosure.open).toBe(true)
    expect(screen.queryByRole('button', { name: 'Edit Botany' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit Science' })).toBeTruthy()
  })
})
