import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { paymentsApi } from './payments-api'
import { UserPaymentsPage } from './UserPaymentsPage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('UserPaymentsPage', () => {
  it('renders recorded Cash/GCash receipts and pending GCash submissions in a ResponsiveTable', async () => {
    vi.spyOn(paymentsApi, 'transactions').mockResolvedValue({
      items: [
        {
          id: 'Printing:12',
          channel: 'Onsite',
          kind: 'Printing',
          description: 'capstone.pdf',
          reference: 'PG-20261208-ABCD',
          method: 'GCash',
          status: 'Issued',
          date: '2026-12-08T00:10:00Z',
          amountCentavos: 3500,
          principalCentavos: 3500,
          feeCentavos: 0,
          receiptId: 12,
          payment: null,
        },
        {
          id: 'GCash:00000000-0000-4000-8000-000000000022',
          channel: 'Online',
          kind: 'Fine',
          description: 'Library fine (GCash)',
          reference: '0012345678901',
          method: 'GCash',
          status: 'Pending',
          date: '2026-12-08T00:15:00Z',
          amountCentavos: 4000,
          principalCentavos: 4000,
          feeCentavos: 0,
          receiptId: null,
          payment: {
            gcashSubmission: true,
            submissionId: '00000000-0000-4000-8000-000000000022',
          } as never,
        },
      ],
      pagination: { page: 1, limit: 12, total: 2 },
    })

    render(
      <MemoryRouter>
        <UserPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('table')).toBeTruthy()
    expect(screen.getByText('capstone.pdf')).toBeTruthy()
    expect(screen.getByText('0012 345 678901')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Download PG-20261208-ABCD/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /View status/i }).getAttribute('href')).toBe(
      '/payments/result?submission=00000000-0000-4000-8000-000000000022',
    )
  })
})
