import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as authStorage from '../auth/auth-storage'
import { printingRefundsApi, type PrintingRefund } from '../printing/printing-api'
import { AdminPaymentsPage } from './AdminPaymentsPage'
import { PAYMENT_UPDATE_EVENT } from './payment-updates'
import { gcashApi } from './payments-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const pendingItem = {
  submissionId: '00000000-0000-4000-8000-000000000033',
  kind: 'Printing' as const,
  targetId: 101,
  userId: 1,
  accountId: 10,
  payerName: 'Juan Dela Cruz',
  schoolId: '02000111111',
  description: 'capstone.pdf',
  amountPhp: 35,
  amountCentavos: 3500,
  gcashReference: '0012345678901',
  senderMobile: '09171234567',
  reviewStatus: 'Pending',
  reviewedByUserId: null,
  reviewedByName: null,
  reviewedAt: null,
  reviewNote: null,
  version: 1,
  receiptId: null,
  receiptNumber: null,
  createdAt: '2026-12-08T00:00:00Z',
  updatedAt: '2026-12-08T00:00:00Z',
}

describe('AdminPaymentsPage', () => {
  it('lists pending GCash submissions in a table and lets Librarian verify a receipt', async () => {
    vi.spyOn(authStorage, 'getCurrentIdentity').mockReturnValue({
      id: 20,
      accountId: 20,
      role: 'Librarian',
      schoolId: 'LIB-001',
      fullName: 'Head Librarian',
    } as never)
    vi.spyOn(gcashApi, 'listAdminQueue').mockResolvedValue({
      items: [pendingItem],
      pagination: { page: 1, limit: 25, total: 1 },
    })
    vi.spyOn(printingRefundsApi, 'adminList').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
    })
    const verifySpy = vi.spyOn(gcashApi, 'verifySubmission').mockResolvedValue({
      ...pendingItem,
      reviewStatus: 'Verified',
      receiptId: 88,
      receiptNumber: 'PG-20261208-ABCD',
    })

    render(
      <MemoryRouter>
        <AdminPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Juan Dela Cruz')).toBeTruthy()
    expect(screen.getByText('0012 345 678901')).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /GCash setup/i })).toBeNull()
    expect(screen.getByPlaceholderText('Search ref #, name, or Student ID')).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Service charges/i })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Review receipt/i }))
    expect(await screen.findByText(/Verify GCash payment receipt/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Verify & record payment/i }))
    await waitFor(() => expect(verifySpy).toHaveBeenCalledWith(pendingItem.submissionId, undefined))
  })

  it('hides Send receipt on verified payments without a refund request and shows Pay refund only when requested', async () => {
    vi.spyOn(authStorage, 'getCurrentIdentity').mockReturnValue({
      id: 20,
      accountId: 20,
      role: 'Librarian',
      schoolId: 'LIB-001',
      fullName: 'Head Librarian',
    } as never)
    const verifiedNoRefund = {
      ...pendingItem,
      submissionId: '00000000-0000-4000-8000-000000000041',
      targetId: 201,
      description: 'no-refund.pdf',
      reviewStatus: 'Verified',
      receiptId: 91,
      receiptNumber: 'PG-20261210-0001',
    }
    const verifiedWithRefund = {
      ...pendingItem,
      submissionId: '00000000-0000-4000-8000-000000000042',
      targetId: 202,
      description: 'with-refund.pdf',
      reviewStatus: 'Verified',
      receiptId: 92,
      receiptNumber: 'PG-20261210-0002',
    }
    const requestedRefund: PrintingRefund = {
      refundId: '00000000-0000-4000-8000-000000000099',
      refundNumber: null,
      requestId: 202,
      userId: 1,
      initiatedBy: 'Borrower',
      refundMethod: 'GCash',
      refundAmountPhp: 35,
      reason: 'Uploaded wrong PDF file',
      recipientGcashName: 'Juan Dela Cruz',
      recipientGcashMobileMasked: '09•• ••• 4567',
      recipientGcashMobile: '09171234567',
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
      studentName: 'Juan Dela Cruz',
      schoolId: '02000111111',
      fileName: 'with-refund.pdf',
      jobStatus: 'Pending',
      paymentStatus: 'Paid',
      createdAt: '2026-12-10T01:00:00Z',
      updatedAt: '2026-12-10T01:00:00Z',
    }
    vi.spyOn(gcashApi, 'listAdminQueue').mockResolvedValue({
      items: [verifiedNoRefund, verifiedWithRefund],
      pagination: { page: 1, limit: 25, total: 2 },
    })
    vi.spyOn(printingRefundsApi, 'adminList').mockResolvedValue({
      items: [requestedRefund],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    })
    vi.spyOn(printingRefundsApi, 'adminGet').mockResolvedValue(requestedRefund)
    vi.spyOn(gcashApi, 'getConfig').mockResolvedValue({
      enabled: true,
      checkout_mode: 'MockCheckout',
      mobile_number: '09170000001',
    } as never)

    render(
      <MemoryRouter>
        <AdminPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('no-refund.pdf')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send receipt/i })).toBeNull()
    const payRefundButtons = screen.getAllByRole('button', { name: /Pay refund/i })
    expect(payRefundButtons).toHaveLength(1)

    fireEvent.click(payRefundButtons[0])
    expect(await screen.findByText(/Complete printing refund/i)).toBeTruthy()
    expect(screen.getByRole('tab', { name: /GCash Express Refund/i })).toBeTruthy()
  })

  it('keeps existing rows visible without flickering during background refreshes', async () => {
    vi.spyOn(authStorage, 'getCurrentIdentity').mockReturnValue({
      id: 20,
      accountId: 20,
      role: 'Librarian',
      schoolId: 'LIB-001',
      fullName: 'Head Librarian',
    } as never)

    let resolveSecondLoad!: (value: { items: typeof pendingItem[]; pagination: { page: number; limit: number; total: number } }) => void
    const secondLoadPromise = new Promise<{ items: typeof pendingItem[]; pagination: { page: number; limit: number; total: number } }>(
      resolve => {
        resolveSecondLoad = resolve
      },
    )

    const listSpy = vi
      .spyOn(gcashApi, 'listAdminQueue')
      .mockResolvedValueOnce({
        items: [pendingItem],
        pagination: { page: 1, limit: 25, total: 1 },
      })
      .mockReturnValueOnce(secondLoadPromise)

    vi.spyOn(printingRefundsApi, 'adminList').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
    })

    render(
      <MemoryRouter>
        <AdminPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Juan Dela Cruz')).toBeTruthy()

    window.dispatchEvent(new Event(PAYMENT_UPDATE_EVENT))
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2))

    expect(screen.getByText('Juan Dela Cruz')).toBeTruthy()
    expect(screen.queryByText(/Loading GCash submissions/i)).toBeNull()

    resolveSecondLoad({
      items: [pendingItem],
      pagination: { page: 1, limit: 25, total: 1 },
    })
    await waitFor(() => expect(screen.getByText('Juan Dela Cruz')).toBeTruthy())
  })
})
