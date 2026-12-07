import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GcashPaymentPage } from './GcashPaymentPage'
import { gcashApi } from './payments-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const baseOptions = {
  kind: 'Printing' as const,
  targetId: 101,
  description: 'capstone.pdf',
  assessedCentavos: 3500,
  paidCentavos: 0,
  remainingCentavos: 3500,
  feeCentavos: 0,
  paymentAllowed: true,
  blockedReason: null,
  activeSubmission: null,
  receiver: {
    enabled: true,
    accountName: 'STI College Ormoc Library',
    mobileNumber: '09171234567',
    hasQrImage: true,
    qrUpdatedAt: '2026-12-08T00:00:00Z',
    instructions: 'Send exact amount and upload screenshot.',
  },
}

describe('GcashPaymentPage', () => {
  it('shows proactive pre-flight guard when charge is ineligible (accruing fine)', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue({
      ...baseOptions,
      kind: 'Fine',
      targetId: 202,
      paymentAllowed: false,
      blockedReason: 'Return the overdue book first before paying this fine.',
    })

    render(
      <MemoryRouter initialEntries={['/payments/gcash?kind=Fine&targetId=202']}>
        <Routes>
          <Route path="/payments/gcash" element={<GcashPaymentPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText(/Return the overdue book first/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Submit GCash payment/i })).toBeNull()
  })

  it('submits 13-digit GCash reference + screenshot and navigates to /payments/result', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue(baseOptions)
    vi.spyOn(gcashApi, 'checkReference').mockResolvedValue({
      valid: true,
      reference: '0012345678901',
      available: true,
      status: 'Available',
      message: 'Reference number is available.',
    })
    const submitSpy = vi.spyOn(gcashApi, 'submit').mockResolvedValue({
      submissionId: '00000000-0000-4000-8000-000000000077',
      kind: 'Printing',
      targetId: 101,
      userId: 1,
      accountId: 10,
      payerName: 'Student One',
      schoolId: '02000111111',
      description: 'capstone.pdf',
      amountPhp: 35,
      amountCentavos: 3500,
      gcashReference: '0012345678901',
      senderMobile: null,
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
    })

    render(
      <MemoryRouter initialEntries={['/payments/gcash?kind=Printing&targetId=101']}>
        <Routes>
          <Route path="/payments/gcash" element={<GcashPaymentPage />} />
          <Route path="/payments/result" element={<div>Result screen reached</div>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('STI College Ormoc Library')).toBeTruthy()
    expect(screen.getByText('09171234567')).toBeTruthy()

    const refInput = screen.getByLabelText(/GCash reference number/i)
    fireEvent.change(refInput, { target: { value: '0012345678901' } })
    await screen.findByText(/Reference number is available/i)

    const fileInput = screen.getByLabelText(/GCash receipt screenshot/i) as HTMLInputElement
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'receipt.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [png] } })

    const submitBtn = screen.getByRole('button', { name: /Submit GCash payment/i })
    await waitFor(() => expect((submitBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(submitBtn)

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Result screen reached')).toBeTruthy()
  })
})
