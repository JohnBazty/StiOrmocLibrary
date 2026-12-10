import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LostBookRulesPanel } from './LostBookRulesPanel'

const api = vi.hoisted(() => ({
  lostBookSettings: vi.fn(),
  saveLostBookSettings: vi.fn(),
}))
vi.mock('./clearance-api', () => ({ clearanceApi: api }))

const initialPayload = {
  settings: {
    allowReplaceCopy: true,
    allowPayBookPrice: true,
    requireSameTitleEdition: true,
    replacementDeadlineDays: 14,
    allowSupplierQuotationFallback: true,
    borrowerInstructions: 'Coordinate with the circulation desk before purchasing a replacement copy.',
    version: 2,
    updatedAt: '2026-12-08T01:00:00.000Z',
    updatedByName: 'Head Librarian',
  },
  history: [
    {
      eventId: 1,
      version: 2,
      snapshot: {
        allowReplaceCopy: true,
        allowPayBookPrice: true,
        requireSameTitleEdition: true,
        replacementDeadlineDays: 14,
        allowSupplierQuotationFallback: true,
        borrowerInstructions: 'Coordinate with the circulation desk before purchasing a replacement copy.',
      },
      reason: 'Set 14-day replacement deadline.',
      actorName: 'Head Librarian',
      createdAt: '2026-12-08T01:00:00.000Z',
    },
  ],
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('LostBookRulesPanel', () => {
  it('loads rules, proactively blocks unchecking both settlement options, and validates deadline range', async () => {
    api.lostBookSettings.mockResolvedValue(initialPayload)
    render(<LostBookRulesPanel />)

    await screen.findByRole('heading', { name: 'Current lost-book rules' })
    const replaceBox = screen.getByLabelText(/Allow physical copy replacement/i) as HTMLInputElement
    const payBox = screen.getByLabelText(/Allow paying original book price/i) as HTMLInputElement
    const saveBtn = screen.getByRole('button', { name: 'Save lost-book rules' }) as HTMLButtonElement

    // Unchecking both settlement options triggers immediate inline error and disables Save
    fireEvent.click(replaceBox)
    fireEvent.click(payBox)
    expect(screen.getByRole('alert').textContent).toContain('Keep at least one lost-book settlement option enabled.')
    expect(saveBtn.disabled).toBe(true)

    // Re-enabling replacement clears that error
    fireEvent.click(replaceBox)
    expect(screen.queryByText('Keep at least one lost-book settlement option enabled.')).toBeNull()

    // Invalid replacement deadline (> 90) triggers immediate inline error
    const deadlineInput = screen.getByLabelText(/Replacement copy deadline/i)
    fireEvent.change(deadlineInput, { target: { value: '120' } })
    expect(screen.getByRole('alert').textContent).toContain('1 to 90 days')
    expect(saveBtn.disabled).toBe(true)
  })

  it('saves valid rule updates with optimistic version and displays collapsible change history', async () => {
    api.lostBookSettings.mockResolvedValue(initialPayload)
    api.saveLostBookSettings.mockResolvedValue({
      settings: {
        ...initialPayload.settings,
        allowPayBookPrice: false,
        replacementDeadlineDays: 21,
        version: 3,
      },
      history: [
        {
          eventId: 2,
          version: 3,
          snapshot: {
            ...initialPayload.settings,
            allowPayBookPrice: false,
            replacementDeadlineDays: 21,
          },
          reason: 'Require copy replacement for this term.',
          actorName: 'Head Librarian',
          createdAt: '2026-12-08T02:00:00.000Z',
        },
        ...initialPayload.history,
      ],
    })

    render(<LostBookRulesPanel />)
    await screen.findByRole('heading', { name: 'Current lost-book rules' })

    fireEvent.click(screen.getByLabelText(/Allow paying original book price/i))
    fireEvent.change(screen.getByLabelText(/Replacement copy deadline/i), { target: { value: '21' } })
    fireEvent.change(screen.getByLabelText(/Reason for change/i), {
      target: { value: 'Require copy replacement for this term.' },
    })

    const saveBtn = screen.getByRole('button', { name: 'Save lost-book rules' }) as HTMLButtonElement
    expect(saveBtn.disabled).toBe(false)
    fireEvent.click(saveBtn)

    await waitFor(() =>
      expect(api.saveLostBookSettings).toHaveBeenCalledWith({
        allowReplaceCopy: true,
        allowPayBookPrice: false,
        requireSameTitleEdition: true,
        replacementDeadlineDays: 21,
        allowSupplierQuotationFallback: true,
        borrowerInstructions: 'Coordinate with the circulation desk before purchasing a replacement copy.',
        customSettlementOptions: [],
        version: 2,
        reason: 'Require copy replacement for this term.',
      }),
    )

    expect(await screen.findByText(/Lost-book rules updated/i)).toBeTruthy()
    expect(screen.getByText(/Recent rule changes \(2\)/i)).toBeTruthy()
  })

  it('allows adding a custom settlement option and saving it', async () => {
    api.lostBookSettings.mockResolvedValue(initialPayload)
    api.saveLostBookSettings.mockImplementation(async payload => ({
      settings: {
        ...initialPayload.settings,
        customSettlementOptions: payload.customSettlementOptions,
        version: 3,
      },
      history: initialPayload.history,
    }))

    render(<LostBookRulesPanel />)
    await screen.findByRole('heading', { name: 'Current lost-book rules' })

    fireEvent.change(screen.getByLabelText(/Option name/i), {
      target: { value: 'Donate approved replacement title' },
    })
    fireEvent.change(screen.getByLabelText(/Description \(optional\)/i), {
      target: { value: 'Subject to librarian approval.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add settlement option/i }))

    expect(screen.getByText('Donate approved replacement title')).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/Reason for change/i), {
      target: { value: 'Add donation settlement option.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save lost-book rules' }))

    await waitFor(() => expect(api.saveLostBookSettings).toHaveBeenCalledTimes(1))
    const sentPayload = api.saveLostBookSettings.mock.calls[0]?.[0]
    expect(sentPayload.customSettlementOptions).toHaveLength(1)
    expect(sentPayload.customSettlementOptions[0]).toMatchObject({
      label: 'Donate approved replacement title',
      description: 'Subject to librarian approval.',
      enabled: true,
    })
  })
})
