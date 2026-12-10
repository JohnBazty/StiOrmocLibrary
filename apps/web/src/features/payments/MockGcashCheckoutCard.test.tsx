import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockGcashCheckoutCard } from './MockGcashCheckoutCard'
import { mockGcashApi, type GcashOptions, type MockGcashCheckout } from './payments-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const options: GcashOptions = {
  kind: 'Printing',
  targetId: 101,
  description: 'capstone.pdf',
  assessedCentavos: 3500,
  paidCentavos: 0,
  remainingCentavos: 3500,
  feeCentavos: 0,
  paymentAllowed: true,
  blockedReason: null,
  activeSubmission: null,
  checkoutMode: 'Both',
  mockAutoVerify: false,
  mockAcceptAnyCredentials: true,
  mockDemoAccounts: [],
  pendingMockCheckout: null,
  receiver: {
    enabled: true,
    accountName: 'STI College Ormoc Library',
    mobileNumber: '09171234567',
    hasQrImage: false,
    qrUpdatedAt: null,
    instructions: null,
  },
}

const generatedCheckout: MockGcashCheckout = {
  checkoutId: '00000000-0000-4000-8000-000000000099',
  direction: 'BorrowerPayment',
  kind: 'Printing',
  targetId: 101,
  printRefundId: null,
  gcashReference: '9001234567890',
  amountPhp: 35,
  amountCentavos: 3500,
  senderMaskedMobile: '0917 ••• 6315',
  recipientLabel: 'STI College Ormoc Library',
  status: 'ReceiptGenerated',
  submissionId: null,
  receiptId: null,
  receiptImageUrl: '/api/v1/user/payments/mock-gcash/00000000-0000-4000-8000-000000000099/receipt-image',
  receiptDownloadUrl: '/api/v1/user/payments/mock-gcash/00000000-0000-4000-8000-000000000099/receipt-image?download=1',
  createdAt: '2026-12-08T15:00:00Z',
  sentAt: null,
}

describe('MockGcashCheckoutCard', () => {
  it('completes 4-step mock GCash checkout, downloads PNG, and sends receipt to Admin', async () => {
    const paySpy = vi.spyOn(mockGcashApi, 'pay').mockResolvedValue(generatedCheckout)
    const downloadSpy = vi.spyOn(mockGcashApi, 'downloadReceiptPng').mockResolvedValue()
    const sendSpy = vi.spyOn(mockGcashApi, 'sendToAdmin').mockResolvedValue({
      checkout: { ...generatedCheckout, status: 'SentToAdmin', submissionId: '00000000-0000-4000-8000-000000000088' },
      submissionId: '00000000-0000-4000-8000-000000000088',
    })

    render(
      <MemoryRouter initialEntries={['/payments/gcash?kind=Printing&targetId=101']}>
        <Routes>
          <Route path="/payments/gcash" element={<MockGcashCheckoutCard options={options} backPath="/student/printing" />} />
          <Route path="/payments/result" element={<div>Sent to Admin Result Screen</div>} />
        </Routes>
      </MemoryRouter>,
    )

    // Step 1: mobile number (+63 normalization)
    expect(screen.getByRole('heading', { name: 'Practice GCash checkout' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/GCash mobile number/i), { target: { value: '+63 917-123-6315' } })
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }))

    // Step 2: 4-digit MPIN
    expect(screen.getByText('Use the demo PIN. Keep your real GCash MPIN private.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/4-digit demo MPIN/i), { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: /Review payment/i }))

    // Step 3: confirm & pay
    fireEvent.click(screen.getByRole('button', { name: /Pay ₱35.00/i }))
    await waitFor(() => expect(paySpy).toHaveBeenCalledTimes(1))

    // Step 4: receipt ready with Download only (no Send receipt to Library Staff)
    expect(await screen.findByText(/Payment sent/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send receipt to Library Staff/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Download Receipt \(PNG\)/i }))
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledWith(generatedCheckout.checkoutId, generatedCheckout.gcashReference))
  })

  it('restores a pendingMockCheckout directly into Step 4 with Download only', () => {
    render(
      <MemoryRouter>
        <MockGcashCheckoutCard
          options={{ ...options, pendingMockCheckout: generatedCheckout }}
          backPath="/student/printing"
        />
      </MemoryRouter>,
    )

    expect(screen.getByText(/Payment sent/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send receipt to Library Staff/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Download Receipt \(PNG\)/i })).toBeTruthy()
  })
})
