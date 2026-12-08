import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CompletePrintRefundDialog } from './CompletePrintRefundDialog'
import type { PrintingRefund } from './printing-api'

const refundsApi = vi.hoisted(() => ({
  adminGet: vi.fn(),
  adminComplete: vi.fn(),
}))
const deliveryApi = vi.hoisted(() => ({
  capabilities: vi.fn(),
}))

vi.mock('./printing-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./printing-api')>()
  return { ...actual, printingRefundsApi: { ...actual.printingRefundsApi, ...refundsApi } }
})
vi.mock('../payments/payments-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../payments/payments-api')>()
  return { ...actual, receiptDeliveryApi: deliveryApi }
})

const cashRefund: PrintingRefund = {
  refundId: '00000000-0000-4000-8000-000000000001',
  refundNumber: null,
  requestId: 101,
  userId: 1,
  initiatedBy: 'Borrower',
  refundMethod: 'Cash',
  refundAmountPhp: 25,
  reason: 'Uploaded wrong document before printing.',
  recipientGcashName: null,
  recipientGcashMobileMasked: null,
  refundStatus: 'Approved',
  reviewedByName: 'Librarian One',
  reviewedAt: '2026-12-08T02:00:00Z',
  reviewNote: null,
  completedByName: null,
  completedAt: null,
  completionNote: null,
  gcashRefundReference: null,
  hasProofImage: false,
  version: 2,
  studentName: 'Student One',
  schoolId: '02000123456',
  fileName: 'thesis.pdf',
  jobStatus: 'Pending',
  paymentStatus: 'Paid',
  createdAt: '2026-12-08T02:00:00Z',
  updatedAt: '2026-12-08T02:00:00Z',
}

describe('CompletePrintRefundDialog', () => {
  it('requires cash handoff confirmation and keeps Send refund proof receipt checked by default', async () => {
    refundsApi.adminGet.mockResolvedValue(cashRefund)
    deliveryApi.capabilities.mockResolvedValue({ emailConfigured: false })
    refundsApi.adminComplete.mockResolvedValue({ ...cashRefund, refundStatus: 'Completed', refundNumber: 'RF-20261208-000001' })
    const onCompleted = vi.fn()

    render(<CompletePrintRefundDialog refund={cashRefund} onClose={vi.fn()} onCompleted={onCompleted} />)

    const completeBtn = screen.getByRole('button', { name: 'Complete refund' }) as HTMLButtonElement
    expect(completeBtn.disabled).toBe(true)

    const sendCheckbox = screen.getByLabelText(/Send refund proof receipt to user/i) as HTMLInputElement
    expect(sendCheckbox.checked).toBe(true)

    fireEvent.click(screen.getByLabelText(/verified the borrower's STI School ID/i))
    expect(completeBtn.disabled).toBe(false)

    fireEvent.click(completeBtn)
    await waitFor(() =>
      expect(refundsApi.adminComplete).toHaveBeenCalledWith(
        cashRefund.refundId,
        expect.objectContaining({ sendReceipt: true, deliveryChannel: 'InApp' }),
      ),
    )
    expect(onCompleted).toHaveBeenCalledTimes(1)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
