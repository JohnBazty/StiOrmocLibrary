import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CompletePrintRefundDialog } from './CompletePrintRefundDialog'
import type { PrintingRefund } from './printing-api'

const refundsApi = vi.hoisted(() => ({
  adminGet: vi.fn(),
  adminComplete: vi.fn(),
  adminMockGcashComplete: vi.fn(),
  downloadProofPng: vi.fn(),
  downloadPdf: vi.fn(),
}))
const deliveryApi = vi.hoisted(() => ({
  capabilities: vi.fn(),
}))
const gcashConfigApi = vi.hoisted(() => ({
  getConfig: vi.fn(),
}))

vi.mock('./printing-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./printing-api')>()
  return { ...actual, printingRefundsApi: { ...actual.printingRefundsApi, ...refundsApi } }
})
vi.mock('../payments/payments-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../payments/payments-api')>()
  return { ...actual, receiptDeliveryApi: deliveryApi, gcashApi: { ...actual.gcashApi, ...gcashConfigApi } }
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

  it('completes a GCash printing refund via Mock GCash Pay (Number + PIN) and shows PNG/PDF downloads', async () => {
    const gcashRefund: PrintingRefund = {
      ...cashRefund,
      refundMethod: 'GCash',
      recipientGcashName: 'Student One',
      recipientGcashMobile: '09171236315',
      recipientGcashMobileMasked: '0917 ••• 6315',
    }
    refundsApi.adminGet.mockResolvedValue(gcashRefund)
    deliveryApi.capabilities.mockResolvedValue({ emailConfigured: false })
    gcashConfigApi.getConfig.mockResolvedValue({ mobile_number: '09170000001', checkout_mode: 'Both' })
    refundsApi.adminMockGcashComplete.mockResolvedValue({
      refundId: gcashRefund.refundId,
      refundNumber: 'RF-20261208-ABC123',
      requestId: 101,
      refundAmountPhp: 25,
      gcashRefundReference: '9009876543210',
      proofImageUrl: `/api/v1/admin/printing/refunds/${gcashRefund.refundId}/proof-image`,
      proofDownloadUrl: `/api/v1/admin/printing/refunds/${gcashRefund.refundId}/proof-image?download=1`,
      pdfDownloadUrl: `/api/v1/admin/printing/refunds/${gcashRefund.refundId}/pdf?download=1`,
      receiptDelivery: { deliveryId: 'del-1' },
    })
    const onCompleted = vi.fn()

    render(<CompletePrintRefundDialog refund={gcashRefund} onClose={vi.fn()} onCompleted={onCompleted} />)

    const pinInput = await screen.findByLabelText(/4-digit mock PIN/i)
    fireEvent.change(screen.getByLabelText(/Library mock GCash mobile number/i), { target: { value: '09170000001' } })
    fireEvent.change(pinInput, { target: { value: '1234' } })

    const payBtn = screen.getByRole('button', { name: /Pay refund ₱25.00 with Mock GCash & send receipt/i })
    await waitFor(() => expect((payBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(payBtn)

    await waitFor(() =>
      expect(refundsApi.adminMockGcashComplete).toHaveBeenCalledWith(
        gcashRefund.refundId,
        expect.objectContaining({ mobileNumber: '09170000001', pin: '1234', sendReceiptToUser: true }),
      ),
    )
    expect(await screen.findByText(/Mock GCash refund completed & receipt sent/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Download GCash refund receipt \(PNG\)/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Download refund record \(PDF\)/i })).toBeTruthy()
    expect(onCompleted).toHaveBeenCalledTimes(1)
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
