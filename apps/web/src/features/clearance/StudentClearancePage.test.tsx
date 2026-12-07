import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudentClearancePage } from './StudentClearancePage'

const api = vi.hoisted(() => ({ mine: vi.fn(), lostBookPolicy: vi.fn().mockResolvedValue(null) }))
const payments = vi.hoisted(() => ({ sync: vi.fn().mockResolvedValue({checked:0,failed:0}) }))
vi.mock('./clearance-api', () => ({ clearanceApi: api }))
vi.mock('../payments/payments-api',()=>({paymentsApi:payments}))

const base = {
  status: 'Cleared', reason: 'No library obligations', checkedAt: '2026-09-25T10:00:00+08:00',
  summary: { activeLoans: 0, unpaidOverdueFines: 0, unpaidReplacementCharges: 0, totalOutstanding: 0 },
  loans: [], fines: [], lostBooks: [], activeOverride: null,
}

it('does not show blocked clearance or zero balances during an outage and recovers on Refresh', async () => {
  api.mine.mockRejectedValueOnce(new Error('The library database is temporarily unavailable. Please try again.')).mockResolvedValueOnce(base)
  render(<StudentClearancePage />)
  await screen.findByRole('alert')
  expect(screen.getByText('Clearance status is temporarily unavailable.')).toBeTruthy()
  expect(screen.queryByText('Complete your library requirements before clearance day.')).toBeNull()
  expect(screen.queryByText('No unreturned books.')).toBeNull()
  expect(screen.queryByText('No unpaid charges.')).toBeNull()
  expect(screen.queryByText('₱0.00')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByText('You have no library obligations.')
  expect(screen.getByText('No unreturned books.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('refreshes clearance from current records and confirms the update', async () => {
  api.mine.mockResolvedValueOnce(base).mockResolvedValueOnce({
    ...base, status: 'Not Cleared', reason: 'One unreturned book', checkedAt: '2026-09-25T10:01:00+08:00',
    summary: { ...base.summary, activeLoans: 1 },
  })
  render(<StudentClearancePage />)
  expect(await screen.findByText('You have no library obligations.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('Complete your library requirements before clearance day.')).toBeTruthy()
  expect(screen.getAllByRole('status').map(item => item.textContent).join(' ')).toContain('Clearance updated')
  await waitFor(() => expect(api.mine).toHaveBeenCalledTimes(2))
})

afterEach(() => { cleanup(); vi.clearAllMocks() })

it('keeps requirements visible without a scheduled deadline and avoids a blocked warning', async () => {
  api.mine.mockResolvedValue({...base,status:'Not Cleared',schedule:{termId:1,deadlineAt:null,version:0}})
  render(<StudentClearancePage />)
  expect(await screen.findByText('No clearance schedule has been set for your group.')).toBeTruthy()
  expect(screen.getByText('Requirements to complete')).toBeTruthy()
  expect(screen.queryByText('Your clearance is currently blocked.')).toBeNull()
})
it('shows an overdue clearance warning only for incomplete requirements after the deadline', async () => {
  api.mine.mockResolvedValue({...base,status:'Not Cleared',schedule:{termId:1,deadlineAt:'2000-01-01T17:00:00+08:00',version:1}})
  render(<StudentClearancePage />)
  expect(await screen.findByText('Your clearance is currently blocked.')).toBeTruthy()
  expect(screen.getByText('Clearance overdue')).toBeTruthy()
})
it('keeps completed requirements clear even after the deadline', async () => {
  api.mine.mockResolvedValue({...base,schedule:{termId:1,deadlineAt:'2000-01-01T17:00:00+08:00',version:1}})
  render(<StudentClearancePage />)
  expect(await screen.findByText('Requirements complete')).toBeTruthy()
  expect(screen.queryByText('Your clearance is currently blocked.')).toBeNull()
})
it('shows an authorized approval without claiming outstanding requirements are completed', async () => {
  api.mine.mockResolvedValue({...base,status:'Cleared',computedStatus:'Not Cleared',activeOverride:{status:'Cleared',reason:'Authorized exception',appliedBy:'Librarian',appliedAt:'2026-10-01T10:00:00+08:00'},summary:{...base.summary,activeLoans:1},schedule:{termId:1,deadlineAt:'2000-01-01T17:00:00+08:00',version:1}})
  render(<StudentClearancePage />)
  expect(await screen.findByText('Your clearance has an authorized approval.')).toBeTruthy()
  expect(screen.getByText('Approved by override')).toBeTruthy()
  expect(screen.queryByText('Your clearance is currently blocked.')).toBeNull()
  expect(screen.queryByText('Requirements complete')).toBeNull()
})
it('refreshes verified payments before replacing unpaid clearance with completed requirements',async()=>{
  api.mine.mockResolvedValueOnce({...base,status:'Not Cleared',computedStatus:'Not Cleared',reason:'PHP 190.00 unpaid overdue fines',summary:{...base.summary,unpaidOverdueFines:190,totalOutstanding:190},fines:[{fineId:1,title:'Returned book',amount:190,basis:'Daily',overdueUnits:19,rate:10}]}).mockResolvedValue({...base,computedStatus:'Cleared'})
  render(<StudentClearancePage/>)
  expect(await screen.findByText('Overdue fine · Returned book')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}))
  expect(await screen.findByText('Requirements complete')).toBeTruthy()
  expect(screen.queryByText('Overdue fine · Returned book')).toBeNull()
  expect(screen.getByText('No unpaid charges.')).toBeTruthy()
  expect(payments.sync).toHaveBeenCalledTimes(2)
  expect(payments.sync.mock.invocationCallOrder[0]).toBeLessThan(api.mine.mock.invocationCallOrder[0])
})

it('lists an unpaid book-price charge under outstanding charges', async () => {
  api.mine.mockResolvedValue({
    ...base, status: 'Not Cleared', reason: 'PHP 450.00 unpaid lost-book replacement charges',
    summary: { ...base.summary, unpaidReplacementCharges: 450, totalOutstanding: 450 },
    lostBooks: [{ lostBookReportId: 3, transactionId: 900, titleId: 10, title: 'Clean Code', status: 'Confirmed', chargeResolution: 'Book Price',
      resolutionReason: null, quotationId: null, quotedAmount: null, replacementCharge: 450, paymentStatus: 'Unpaid', reportedAt: '2026-11-12T09:00:00', verifiedAt: '2026-11-12T09:00:00' }],
  })
  render(<StudentClearancePage />)
  expect(await screen.findByText(/Lost-book replacement · Clean Code/)).toBeTruthy()
  expect(screen.queryByText('No unpaid charges.')).toBeNull()
})

it('shows multiple applicable periods in Manila time and keeps requirements independent of the schedule', async () => {
  api.mine.mockResolvedValue({ ...base, schedule: { termId: 1, group: 'BSIT', deadlineAt: '2099-12-03T09:00:00Z', version: 0, windows: [
    { id: 1, group: 'BSIT', startsAt: '2099-12-01T00:00:00Z', endsAt: '2099-12-03T09:00:00Z', version: 1, status: 'Upcoming' },
    { id: 2, group: 'BSIT', startsAt: '2099-12-10T00:00:00Z', endsAt: '2099-12-12T09:00:00Z', version: 1, status: 'Upcoming' },
  ] } })
  render(<StudentClearancePage />)
  expect(await screen.findByRole('region', { name: 'Your clearance schedule' })).toBeTruthy()
  expect(screen.getAllByText('Upcoming')).toHaveLength(2)
  expect(screen.getByText(/BSIT · Philippine time/)).toBeTruthy()
  expect(screen.getByText('You have no library obligations.')).toBeTruthy()
})

it('displays live lost-book rules, replacement deadline, and borrower instructions', async () => {
  api.mine.mockResolvedValue({
    ...base,
    status: 'Not Cleared',
    reason: '1 lost book waiting for a replacement copy',
    lostBooks: [{
      lostBookReportId: 9, transactionId: 40, titleId: 11, title: 'Design Patterns', status: 'Confirmed',
      chargeResolution: 'Awaiting Replacement', resolutionReason: null, quotationId: null, quotedAmount: null,
      replacementCharge: 0, paymentStatus: 'Unpaid', reportedAt: '2026-12-01T00:00:00Z',
      verifiedAt: '2026-12-02T00:00:00Z', replacementDeadlineDays: 14, replacementDueAt: '2026-12-16T00:00:00Z',
    }],
  })
  api.lostBookPolicy.mockResolvedValue({
    allowReplaceCopy: true,
    allowPayBookPrice: false,
    requireSameTitleEdition: true,
    replacementDeadlineDays: 14,
    allowSupplierQuotationFallback: false,
    borrowerInstructions: 'Bring the replacement book to the main counter before exams.',
    updatedAt: '2026-12-08T00:00:00Z',
  })
  render(<StudentClearancePage />)
  expect(await screen.findByRole('heading', { name: 'Lost-book rules' })).toBeTruthy()
  expect(screen.getByText(/within 14 days of confirmation/i)).toBeTruthy()
  expect(screen.getByText('Bring the replacement book to the main counter before exams.')).toBeTruthy()
  expect(screen.queryByText(/Pay the original book price/i)).toBeNull()
  expect(screen.getByText(/Design Patterns/)).toBeTruthy()
})
