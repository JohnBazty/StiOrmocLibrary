import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

  it('clears stale Cash rows when switching to GCash submissions and shows empty state', async () => {
    const spy = vi.spyOn(paymentsApi, 'transactions').mockImplementation(async ({ channel }) => {
      if (channel === 'Online') {
        return { items: [], pagination: { page: 1, limit: 12, total: 0 } }
      }
      return {
        items: [
          {
            id: 'Printing:13',
            channel: 'Onsite',
            kind: 'Printing',
            description: 'cash-doc.pdf',
            reference: 'PR-20261116-000013',
            method: 'Cash',
            status: 'Issued',
            date: '2026-11-16T00:10:00Z',
            amountCentavos: 20000,
            principalCentavos: 20000,
            feeCentavos: 0,
            receiptId: 13,
            payment: null,
          },
        ],
        pagination: { page: 1, limit: 12, total: 1 },
      }
    })

    render(
      <MemoryRouter>
        <UserPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('cash-doc.pdf')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'GCash submissions' }))
    expect(await screen.findByText('No pending or returned GCash submissions')).toBeTruthy()
    expect(screen.queryByText('cash-doc.pdf')).toBeNull()
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ channel: 'Online', search: '', page: 1 }))
  })
})
