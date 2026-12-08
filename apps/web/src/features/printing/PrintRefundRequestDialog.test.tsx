import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PrintRefundRequestDialog } from './PrintRefundRequestDialog'
import type { PrintRequest } from './printing-api'

const refundsApi = vi.hoisted(() => ({
  borrowerRequest: vi.fn(),
}))
vi.mock('./printing-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./printing-api')>()
  return { ...actual, printingRefundsApi: { ...actual.printingRefundsApi, ...refundsApi } }
})

const sampleRequest: PrintRequest = {
  request_id: 101,
  file_name: 'thesis-chapter1.pdf',
  number_of_copies: 1,
  print_type: 'Monochrome',
  paper_size: 'A4',
  page_count: 5,
  total_sheets: 5,
  calculated_cost: 25,
  amount_paid: 25,
  payment_status: 'Paid',
  job_status: 'Pending',
  created_at: '2026-12-08T02:00:00Z',
}

describe('PrintRefundRequestDialog', () => {
  it('validates GCash mobile format and reason length live before submitting', async () => {
    refundsApi.borrowerRequest.mockResolvedValue({ refundId: 'rf-1', refundStatus: 'Requested' })
    const onSubmitted = vi.fn()
    const onClose = vi.fn()

    render(<PrintRefundRequestDialog request={sampleRequest} onClose={onClose} onSubmitted={onSubmitted} />)

    const submit = screen.getByRole('button', { name: 'Submit refund request' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'GCash refund' }))
    fireEvent.change(screen.getByLabelText(/Recipient GCash name/i), { target: { value: 'Juan Dela Cruz' } })
    fireEvent.change(screen.getByLabelText(/Recipient GCash mobile/i), { target: { value: '0917123' } })
    expect(screen.getByText(/11-digit mobile number starting with 09/i)).toBeTruthy()
    expect(submit.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText(/Recipient GCash mobile/i), { target: { value: '09171234567' } })
    fireEvent.change(screen.getByLabelText(/Reason for refund/i), { target: { value: 'Uploaded wrong document before printing.' } })
    expect(submit.disabled).toBe(false)

    fireEvent.click(submit)
    await waitFor(() =>
      expect(refundsApi.borrowerRequest).toHaveBeenCalledWith(
        101,
        expect.objectContaining({
          refundMethod: 'GCash',
          recipientGcashName: 'Juan Dela Cruz',
          recipientGcashMobile: '09171234567',
          reason: 'Uploaded wrong document before printing.',
        }),
      ),
    )
    expect(onSubmitted).toHaveBeenCalledTimes(1)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
