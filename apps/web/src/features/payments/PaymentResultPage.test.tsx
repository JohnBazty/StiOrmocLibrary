import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaymentResultPage } from './PaymentResultPage'
import { gcashApi } from './payments-api'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const baseSub = {
  submissionId: '00000000-0000-4000-8000-000000000055',
  kind: 'Fine' as const,
  targetId: 201,
  userId: 1,
  accountId: 10,
  payerName: 'Student One',
  schoolId: '02000111111',
  description: 'Library fine',
  amountPhp: 40,
  amountCentavos: 4000,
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

describe('PaymentResultPage', () => {
  it('renders Awaiting staff verification with Cancel submission action', async () => {
    vi.spyOn(gcashApi, 'readSubmission').mockResolvedValue(baseSub)
    render(
      <MemoryRouter initialEntries={[`/payments/result?submission=${baseSub.submissionId}`]}>
        <Routes>
          <Route path="/payments/result" element={<PaymentResultPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: /Awaiting staff verification/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Cancel submission/i })).toBeTruthy()
  })

  it('renders Verified & recorded with Download payment record CTA', async () => {
    vi.spyOn(gcashApi, 'readSubmission').mockResolvedValue({
      ...baseSub,
      reviewStatus: 'Verified',
      receiptId: 91,
      receiptNumber: 'FG-20261208-000091',
      reviewedAt: '2026-12-08T00:05:00Z',
    })
    render(
      <MemoryRouter initialEntries={[`/payments/result?submission=${baseSub.submissionId}`]}>
        <Routes>
          <Route path="/payments/result" element={<PaymentResultPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: /Verified & recorded/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Download payment record/i })).toBeTruthy()
  })

  it('renders Returned for correction with staff note and resubmit CTA', async () => {
    vi.spyOn(gcashApi, 'readSubmission').mockResolvedValue({
      ...baseSub,
      reviewStatus: 'Rejected',
      reviewNote: 'Screenshot is cropped, please upload full receipt.',
    })
    render(
      <MemoryRouter initialEntries={[`/payments/result?submission=${baseSub.submissionId}`]}>
        <Routes>
          <Route path="/payments/result" element={<PaymentResultPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText(/Screenshot is cropped/i)).toBeTruthy()
    const resubmit = screen.getByRole('link', { name: /Submit corrected GCash record/i })
    expect(resubmit.getAttribute('href')).toBe('/payments/gcash?kind=Fine&targetId=201')
  })
})
