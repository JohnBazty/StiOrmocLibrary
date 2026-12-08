import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gcashApi } from '../payments/payments-api'
import { PrintGcashReviewDialog } from './PrintGcashReviewDialog'
import type { PrintRequest } from './printing-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const sampleRequest: PrintRequest = {
  request_id: 101,
  full_name: 'Juan Dela Cruz',
  school_id: '02000111111',
  file_name: 'capstone.pdf',
  number_of_copies: 1,
  print_type: 'Monochrome',
  paper_size: 'A4',
  page_count: 10,
  total_sheets: 10,
  calculated_cost: 35,
  payment_status: 'Unpaid',
  job_status: 'Pending',
  created_at: '2026-12-08T00:00:00Z',
  pending_gcash_submission_id: '00000000-0000-4000-8000-000000000099',
}

describe('PrintGcashReviewDialog', () => {
  it('loads pending Printing GCash receipt and verifies it inline', async () => {
    vi.spyOn(gcashApi, 'listAdminQueue').mockResolvedValue({
      items: [
        {
          submissionId: '00000000-0000-4000-8000-000000000099',
          kind: 'Printing',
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
        },
      ],
      pagination: { page: 1, limit: 25, total: 1 },
    })
    const verifySpy = vi.spyOn(gcashApi, 'verifySubmission').mockResolvedValue({} as never)
    const onUpdated = vi.fn()
    const onClose = vi.fn()

    render(
      <PrintGcashReviewDialog
        submissionId="00000000-0000-4000-8000-000000000099"
        request={sampleRequest}
        onUpdated={onUpdated}
        onClose={onClose}
      />,
    )

    expect(await screen.findByText('0012 345 678901')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Verify & record payment/i }))
    await waitFor(() => expect(verifySpy).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000099', undefined))
    expect(onUpdated).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
