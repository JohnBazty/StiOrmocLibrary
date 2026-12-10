import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as authStorage from '../auth/auth-storage'
import { AdminPaymentsPage } from './AdminPaymentsPage'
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
})
