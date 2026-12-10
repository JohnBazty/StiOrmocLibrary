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
  it('renders summary counts, paid receipts, pending GCash submissions, mock GCash receipts, and printing refunds', async () => {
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
        {
          id: 'MockGCash:00000000-0000-4000-8000-000000000033',
          channel: 'Online',
          kind: 'Printing',
          description: 'Printing payment (GCash receipt)',
          reference: '9001234567890',
          method: 'GCash',
          status: 'ReceiptGenerated',
          date: '2026-12-08T00:18:00Z',
          amountCentavos: 2500,
          principalCentavos: 2500,
          feeCentavos: 0,
          receiptId: null,
          payment: {
            mockGcashCheckout: true,
            checkoutId: '00000000-0000-4000-8000-000000000033',
            kind: 'Printing',
            targetId: 44,
          } as never,
        },
        {
          id: 'Refund:00000000-0000-4000-8000-000000000044',
          channel: 'Online',
          kind: 'PrintingRefund',
          description: 'Printing refund (GCash)',
          reference: 'RF-20261208-001',
          method: 'GCash',
          status: 'Completed',
          date: '2026-12-08T00:20:00Z',
          amountCentavos: 1500,
          principalCentavos: 1500,
          feeCentavos: 0,
          receiptId: null,
          payment: {
            printingRefund: true,
            refundId: '00000000-0000-4000-8000-000000000044',
            requestId: 44,
          } as never,
        },
      ],
      summary: {
        totalRecords: 4,
        paidCount: 2,
        paidCentavos: 3500,
        pendingCount: 2,
        pendingCentavos: 6500,
        returnedCount: 0,
      },
      pagination: { page: 1, limit: 25, total: 4 },
    })

    render(
      <MemoryRouter>
        <UserPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('table')).toBeTruthy()
    expect(screen.getByText('capstone.pdf')).toBeTruthy()
    expect(screen.getByText('0012 345 678901')).toBeTruthy()
    expect(screen.getByText('9001 234 567890')).toBeTruthy()
    expect(screen.getByText('RF-20261208-001')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Download PG-20261208-ABCD/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /View status/i }).getAttribute('href')).toBe(
      '/payments/result?submission=00000000-0000-4000-8000-000000000022',
    )
    expect(screen.getByRole('link', { name: /Open receipt/i }).getAttribute('href')).toBe(
      '/payments/gcash?kind=Printing&targetId=44',
    )
    expect(screen.getAllByText('Pending review').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Paid')).toBeTruthy()
    expect(screen.getByText('Refunded')).toBeTruthy()
  })

  it('switches cleanly between All records and Pending review filters without showing stale Paid rows', async () => {
    const spy = vi.spyOn(paymentsApi, 'transactions').mockImplementation(async ({ status }) => {
      if (status === 'pending') {
        return {
          items: [],
          summary: { totalRecords: 1, paidCount: 1, paidCentavos: 20000, pendingCount: 0, pendingCentavos: 0, returnedCount: 0 },
          pagination: { page: 1, limit: 25, total: 0 },
        }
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
        summary: { totalRecords: 1, paidCount: 1, paidCentavos: 20000, pendingCount: 0, pendingCentavos: 0, returnedCount: 0 },
        pagination: { page: 1, limit: 25, total: 1 },
      }
    })

    render(
      <MemoryRouter>
        <UserPaymentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('cash-doc.pdf')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Pending review/i }))
    expect(await screen.findByText('No payments pending review')).toBeTruthy()
    expect(screen.queryByText('cash-doc.pdf')).toBeNull()
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ status: 'pending', search: '', page: 1 }))
  })
})
