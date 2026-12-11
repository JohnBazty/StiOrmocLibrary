import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CirculationReturnDialog } from './CirculationReturnDialog'

const api = vi.hoisted(() => ({ returnPreview: vi.fn(), returnCopy: vi.fn() }))
const conditionsApi = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('./desk-circulation-api', () => ({ deskCirculationApi: api }))
vi.mock('../inventory/copy-conditions-api', () => ({ copyConditionsApi: conditionsApi }))
const preview = { kind: 'TakeHome', id: 7, barcode: 'COPY-7', title: 'Test Book', condition: 'Good', borrower: { name: 'Test Borrower', schoolId: 'TEST-7' }, dueAt: '2026-10-17T00:59:00Z', status: 'Borrowed' }
beforeEach(() => {
  api.returnPreview.mockResolvedValue(preview)
  api.returnCopy.mockResolvedValue({ title: 'Test Book', assessmentNeeded: false })
  conditionsApi.list.mockResolvedValue([
    { conditionId: 1, name: 'Good', behavesAs: 'Good', description: null, isBase: true, isActive: true, sortOrder: 1, copies: 0, updatedAt: '' },
    { conditionId: 2, name: 'Fair', behavesAs: 'Fair', description: null, isBase: true, isActive: true, sortOrder: 2, copies: 0, updatedAt: '' },
    { conditionId: 3, name: 'For Repair', behavesAs: 'For Repair', description: null, isBase: true, isActive: true, sortOrder: 3, copies: 0, updatedAt: '' },
    { conditionId: 4, name: 'Damaged', behavesAs: 'Damaged', description: null, isBase: true, isActive: true, sortOrder: 4, copies: 0, updatedAt: '' },
    { conditionId: 5, name: 'Lost', behavesAs: 'Lost', description: null, isBase: true, isActive: true, sortOrder: 5, copies: 0, updatedAt: '' },
    { conditionId: 12, name: 'Water Stained', behavesAs: 'Damaged', description: 'Wet pages', isBase: false, isActive: true, sortOrder: 6, copies: 0, updatedAt: '' },
  ])
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('Return review dialog', () => {
  it('disables confirmation while looking up a loan, then keeps it read-only until confirmed', async () => {
    let resolve!: (value: typeof preview) => void
    api.returnPreview.mockReturnValue(new Promise(value => { resolve = value }))
    const returned = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={returned} />)
    expect((screen.getByRole('button', { name: 'Confirm return' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Finding the borrower…')).toBeTruthy()
    resolve(preview)
    await screen.findByText('Test Book')
    expect(api.returnCopy).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Assessment note')).toBeNull()
    expect(returned).not.toHaveBeenCalled()
  })

  it('recovers from a failed lookup without recording a return', async () => {
    api.returnPreview.mockRejectedValueOnce(new Error('No active loan found.'))
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={() => {}} />)
    await screen.findByText('No active loan found.')
    fireEvent.click(screen.getByRole('button', { name: 'Try lookup again' }))
    await screen.findByText('Test Book')
    expect(api.returnPreview).toHaveBeenCalledTimes(2)
    expect(api.returnCopy).not.toHaveBeenCalled()
  })

  it('retains the confirmation key when retrying a failed save', async () => {
    api.returnCopy.mockRejectedValueOnce(new Error('Network interrupted')).mockResolvedValueOnce({ title: 'Test Book' })
    const returned = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={returned} />)
    await screen.findByText('Test Book')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await screen.findByText('Network interrupted')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await waitFor(() => expect(returned).toHaveBeenCalledWith('Test Book returned.'))
    expect(api.returnCopy.mock.calls[0][1]).toBe(api.returnCopy.mock.calls[1][1])
  })

  it('prevents duplicate submissions and dismissal while a return is being saved', async () => {
    api.returnCopy.mockReturnValue(new Promise(() => {}))
    const close = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={close} onReturned={() => {}} />)
    await screen.findByText('Test Book')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Saving return…' }))
    expect(api.returnCopy).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('includes optional condition notes only when selected', async () => {
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={() => {}} />)
    await screen.findByText('Test Book')
    fireEvent.click(screen.getByLabelText('Record damage or a condition change'))
    expect((screen.getByRole('button', { name: 'Confirm return' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Condition'), { target: { value: 'Damaged' } })
    fireEvent.change(screen.getByLabelText(/Assessment note/), { target: { value: 'Cover torn' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await waitFor(() => expect(api.returnCopy).toHaveBeenCalled())
    expect(api.returnCopy.mock.calls[0].slice(2)).toEqual(['Damaged', 'Cover torn'])
  })

  it('tells desk staff when a damaged return opened a damage case', async () => {
    api.returnCopy.mockResolvedValue({ title: 'Test Book', assessmentNeeded: true, damageCaseId: 55 })
    const onReturned = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={onReturned} />)
    await screen.findByText('Test Book')
    fireEvent.click(screen.getByLabelText('Record damage or a condition change'))
    fireEvent.change(screen.getByLabelText('Condition'), { target: { value: 'Damaged' } })
    fireEvent.change(screen.getByLabelText(/Assessment note/), { target: { value: 'Cover torn' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await waitFor(() => expect(onReturned).toHaveBeenCalled())
    expect(onReturned.mock.calls[0][0]).toContain('Damage case #55 opened')
  })

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={() => {}} />)
    await screen.findByText('Test Book')
    const close = screen.getByRole('button', { name: 'Close return' })
    const confirm = screen.getByRole('button', { name: 'Confirm return' })
    confirm.focus(); fireEvent.keyDown(document, { key: 'Tab' }); expect(document.activeElement).toBe(close)
    close.focus(); fireEvent.keyDown(document, { key: 'Tab', shiftKey: true }); expect(document.activeElement).toBe(confirm)
  })

  it('loads custom conditions from Condition Maintenance, excludes Lost, and sends conditionDetailId', async () => {
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={() => {}} />)
    await screen.findByText('Test Book')
    fireEvent.click(screen.getByLabelText('Record damage or a condition change'))
    expect(await screen.findByRole('option', { name: 'Water Stained (Damaged)' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Lost' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Condition'), { target: { value: 'Water Stained' } })
    expect((screen.getByRole('button', { name: 'Confirm return' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Assessment note/), { target: { value: 'Spilled water on pages' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))
    await waitFor(() => expect(api.returnCopy).toHaveBeenCalled())
    expect(api.returnCopy.mock.calls[0].slice(2)).toEqual(['Damaged', 'Spilled water on pages', 12])
  })

  it('displays estimated PHP 36 fine preview without saving on open, refresh, or cancel', async () => {
    const overduePreview = {
      ...preview,
      isOverdue: true,
      proposedReturnAt: '2026-12-17T09:50:00+08:00',
      fineReviewToken: 'review-tok-1',
      finePreview: {
        currency: 'PHP',
        timezone: 'Asia/Manila',
        mode: 'estimated',
        isOverdue: true,
        dueAt: '2026-12-16T08:59:00+08:00',
        evaluatedAt: '2026-12-17T09:50:00+08:00',
        hourlyRate: 2,
        dailyRate: 10,
        maximumFine: 500,
        totalBillableHours: 13,
        hourlySubtotal: 26,
        billableDays: 1,
        dailySubtotal: 10,
        combinedBeforeCap: 36,
        capAdjustment: 0,
        capApplied: false,
        finalAmount: 36,
        hourlyByDate: [
          { date: '2026-12-16', operatingHours: '08:00–19:00', billableMinutes: 601, billableHours: 11, rate: 2, subtotal: 22, dailyCharge: 0 },
          { date: '2026-12-17', operatingHours: '08:00–19:00', billableMinutes: 110, billableHours: 2, rate: 2, subtotal: 4, dailyCharge: 10 },
        ],
      },
    }
    api.returnPreview.mockResolvedValue(overduePreview)
    const onClose = vi.fn()
    const onReturned = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={onClose} onReturned={onReturned} />)

    await screen.findByText('Estimated preview')
    expect(screen.getAllByText('₱36.00').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('11 hrs')).toBeTruthy()
    expect(screen.getByText('2 hrs')).toBeTruthy()
    expect(api.returnCopy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh preview' }))
    await waitFor(() => expect(api.returnPreview).toHaveBeenCalledTimes(2))
    expect(api.returnCopy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(api.returnCopy).not.toHaveBeenCalled()
    expect(onReturned).not.toHaveBeenCalled()
  })

  it('offers Reload preview when backend rejects a stale fine preview and displays finalized breakdown on confirmation', async () => {
    const overduePreview = {
      ...preview,
      isOverdue: true,
      proposedReturnAt: '2026-12-17T09:50:00+08:00',
      fineReviewToken: 'review-tok-stale',
      finePreview: {
        mode: 'estimated',
        isOverdue: true,
        dueAt: '2026-12-16T08:59:00+08:00',
        evaluatedAt: '2026-12-17T09:50:00+08:00',
        hourlyRate: 2,
        dailyRate: 10,
        totalBillableHours: 13,
        hourlySubtotal: 26,
        billableDays: 1,
        dailySubtotal: 10,
        combinedBeforeCap: 36,
        finalAmount: 36,
        hourlyByDate: [],
      },
    }
    const staleErr = Object.assign(new Error('Fine preview changed. Review the updated amount before confirming.'), {
      code: 'DESK_RETURN_FINE_CHANGED',
      status: 409,
    })
    api.returnPreview.mockResolvedValue(overduePreview)
    api.returnCopy
      .mockRejectedValueOnce(staleErr)
      .mockResolvedValueOnce({
        title: 'Test Book',
        assessmentNeeded: false,
        returnedAt: '2026-12-17T10:02:00+08:00',
        fineAmount: 38,
        fineId: 91,
        fineBreakdown: {
          mode: 'finalized',
          isOverdue: true,
          dueAt: '2026-12-16T08:59:00+08:00',
          evaluatedAt: '2026-12-17T10:02:00+08:00',
          hourlyRate: 2,
          dailyRate: 10,
          totalBillableHours: 14,
          hourlySubtotal: 28,
          billableDays: 1,
          dailySubtotal: 10,
          combinedBeforeCap: 38,
          finalAmount: 38,
          hourlyByDate: [],
        },
      })

    const onReturned = vi.fn()
    render(<CirculationReturnDialog barcode="COPY-7" onClose={() => {}} onReturned={onReturned} />)

    await screen.findByText('Estimated preview')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))

    await screen.findByText(/Fine preview changed/i)
    fireEvent.click(screen.getByRole('button', { name: 'Reload preview' }))
    await waitFor(() => expect(api.returnPreview).toHaveBeenCalledTimes(2))

    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, save' }))

    await screen.findByRole('heading', { name: 'Return recorded' })
    expect(screen.getByText('Final recorded fine')).toBeTruthy()
    expect(screen.getAllByText('₱38.00').length).toBeGreaterThanOrEqual(2)
    expect(onReturned).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onReturned).toHaveBeenCalledWith('Test Book returned.')
  })
})
