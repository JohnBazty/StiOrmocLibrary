import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaymentAction } from './PaymentAction'
import { gcashApi } from './payments-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const baseOptions = {
  kind: 'Printing' as const,
  targetId: 101,
  description: 'thesis.pdf',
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
    qrUpdatedAt: null,
    instructions: null,
  },
}

describe('PaymentAction', () => {
  it('links directly to /payments/gcash when charge is payable', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue(baseOptions)
    render(
      <MemoryRouter>
        <PaymentAction kind="Printing" targetId={101} title="thesis.pdf" />
      </MemoryRouter>,
    )
    const link = await screen.findByRole('link', { name: /Pay with GCash/i })
    expect(link.getAttribute('href')).toBe('/payments/gcash?kind=Printing&targetId=101')
    expect(screen.getByRole('button', { name: /Upload receipt/i })).toBeTruthy()
  })

  it('opens Upload receipt dialog and auto-detects 13-digit ref from downloaded receipt filename', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue(baseOptions)
    const submitSpy = vi.spyOn(gcashApi, 'submit').mockResolvedValue({
      submissionId: '00000000-0000-4000-8000-000000000055',
      kind: 'Printing',
      targetId: 101,
      userId: 1,
      accountId: 10,
      payerName: 'Student One',
      schoolId: '02000111111',
      description: 'thesis.pdf',
      amountPhp: 35,
      amountCentavos: 3500,
      gcashReference: '9001234567890',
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
      <MemoryRouter>
        <PaymentAction kind="Printing" targetId={101} title="thesis.pdf" />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Upload receipt/i }))
    const fileInput = await screen.findByLabelText(/Receipt image \(PNG or JPEG\)/i)
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'gcash-receipt-9001234567890.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [png] } })

    expect(await screen.findByText(/Ref\. No\. detected:/i)).toBeTruthy()
    const uploadSubmit = screen.getAllByRole('button', { name: /Upload receipt/i }).pop()!
    fireEvent.click(uploadSubmit)
    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1))
  })

  it('shows GCash awaiting review badge and status link when a Pending submission exists', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue({
      ...baseOptions,
      paymentAllowed: false,
      activeSubmission: {
        submissionId: '00000000-0000-4000-8000-000000000011',
        kind: 'Printing',
        targetId: 101,
        userId: 1,
        accountId: 10,
        payerName: 'Student One',
        schoolId: '02000111111',
        description: 'thesis.pdf',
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
      },
    })
    render(
      <MemoryRouter>
        <PaymentAction kind="Printing" targetId={101} title="thesis.pdf" />
      </MemoryRouter>,
    )
    expect(await screen.findByText(/GCash awaiting review/i)).toBeTruthy()
    const statusLink = screen.getByRole('link', { name: /View GCash status/i })
    expect(statusLink.getAttribute('href')).toBe('/payments/result?submission=00000000-0000-4000-8000-000000000011')
  })

  it('shows N/A with the blocked reason when payment is not yet allowed (e.g. accruing fine)', async () => {
    vi.spyOn(gcashApi, 'options').mockResolvedValue({
      ...baseOptions,
      kind: 'Fine',
      targetId: 202,
      paymentAllowed: false,
      blockedReason: 'Return the overdue book first before paying this fine.',
    })
    render(
      <MemoryRouter>
        <PaymentAction kind="Fine" targetId={202} title="Clean Code" allowNew={false} />
      </MemoryRouter>,
    )
    expect(await screen.findByText('N/A')).toBeTruthy()
    expect(screen.getByText(/Return the overdue book first before paying this fine\./i)).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Pay with GCash/i })).toBeNull()
  })
})
