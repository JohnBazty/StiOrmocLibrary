import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPrintRefundsPanel } from './AdminPrintRefundsPanel'

const refundsApi = vi.hoisted(() => ({
  adminList: vi.fn(),
  adminApprove: vi.fn(),
  adminReject: vi.fn(),
  downloadPdf: vi.fn(),
}))

vi.mock('./printing-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./printing-api')>()
  return { ...actual, printingRefundsApi: { ...actual.printingRefundsApi, ...refundsApi } }
})

describe('AdminPrintRefundsPanel', () => {
  it('renders masked GCash mobile in the table and lets Librarian approve a requested refund', async () => {
    refundsApi.adminList.mockResolvedValue({
      items: [{
        refundId: 'rf-1',
        refundNumber: null,
        requestId: 101,
        userId: 1,
        initiatedBy: 'Borrower',
        refundMethod: 'GCash',
        refundAmountPhp: 25,
        reason: 'Wrong file uploaded before printing.',
        recipientGcashName: 'Student One',
        recipientGcashMobileMasked: '09•• ••• 4567',
        refundStatus: 'Requested',
        reviewedByName: null,
        reviewedAt: null,
        reviewNote: null,
        completedByName: null,
        completedAt: null,
        completionNote: null,
        gcashRefundReference: null,
        hasProofImage: false,
        version: 1,
        studentName: 'Student One',
        schoolId: '02000123456',
        fileName: 'thesis.pdf',
        jobStatus: 'Pending',
        paymentStatus: 'Paid',
        createdAt: '2026-12-08T02:00:00Z',
        updatedAt: '2026-12-08T02:00:00Z',
      }],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    })
    refundsApi.adminApprove.mockResolvedValue({ refundId: 'rf-1', refundStatus: 'Approved' })

    render(<AdminPrintRefundsPanel />)

    expect(await screen.findByText('09•• ••• 4567')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(refundsApi.adminApprove).toHaveBeenCalledWith('rf-1'))
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
